---
id: architecture-overview
title: Architecture overview
status: draft
date: 2026-12-16
sources:
  - docs/decisions/0007-single-host-modular-core.md
  - docs/decisions/0008-adapter-and-image-contract.md
  - docs/decisions/0009-instance-states-secrets-api.md
  - docs/decisions/0010-agent-access-and-mcp.md
  - docs/decisions/0011-delivery-and-lean-ci.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
  - docs/research/2026-12-07-s4-host-shutdown.md
---

# Architecture overview

How GameWarden is built. Living: it describes the target and follows the code once the code exists. Why it is this
way is in the ADRs linked from each section. Terms are in the [glossary](../product/glossary.md).

## System context

```text
 Operator ─ browser ─┐                       ┌─ Discord (NEXT)
 Agent ─── MCP ──────┤ LAN / VPN             │
                     ▼                       │
 ┌──────────── game host (Ubuntu, Docker) ───┼───────────────────────────────┐
 │  prod stack: gamewarden          dev stack: gamewarden-dev                │
 │  ┌──────────────────┐            ┌──────────────────┐                     │
 │  │ core (id main)   │            │ core (id dev)    │  :edge, timer pull  │
 │  │ API·SSE·MCP·panel│            │ API·SSE·MCP·panel│                     │
 │  └────────┬─────────┘            └────────┬─────────┘                     │
 │           │ Docker socket (root)          │                               │
 │           ▼                               ▼                               │
 │  gw-main-* containers + volumes   gw-dev-* containers + volumes (limited) │
 └───────────────────────────────────────────────────────────────────────────┘
          ▲ players (ports the Operator publishes)          ▲ docker pull: GHCR
```

- One host; scaling is vertical ([ADR-0007](../decisions/0007-single-host-modular-core.md)).
- Two Cores may share the host. Each touches only resources labelled with its own Core id.
- Images come from GHCR; GitHub never reaches the host
  ([ADR-0011](../decisions/0011-delivery-and-lean-ci.md)).
- The network to players and to the panel is the Operator's ([Q-001](../questions.md#q-001-how-do-friends-reach-a-linux-host)).

## Inside Core

One Node.js 26 process ([ADR-0006](../decisions/0006-stack.md)). Layers, imported in this direction only, checked by a
lint rule in CI:

```text
api ─────────┐
(Fastify, SSE,├──► app ──► domain ──► contracts
 MCP)        │    (commands, queues,   (state machine,   (zod schemas,
infra ───────┘     jobs, scheduler,     crash policy,     types, OpenAPI,
(Docker client,    ports)               reconcile plan)   adapter schema)
 SQLite, HTTP)  implements app's ports
```

| Module | In | Owns |
| --- | --- | --- |
| `contracts` | `packages/contracts` | Adapter manifest schema, API schemas, event types. The source the JSON Schema and OpenAPI files are generated from. |
| `domain` | `apps/core/src/domain` | Instance state machine, crash policy with back-off (REQ-LC-007), the reconcile plan (desired, actual → steps). Pure, no I/O, tested with a fake clock. |
| `app` | `apps/core/src/app` | Commands (create, start, stop, restart, update, delete), one serialized queue per instance (REQ-LC-006), jobs, the scheduler (REQ-BK-004), the event bus, introspection reads (REQ-AG-004). |
| `infra` | `apps/core/src/infra` | `DockerRuntime` (thin client on `node:http`, S3), SQLite through Kysely (ADR-0002), adapter loading, game integrations, the host doctor. |
| `api` | `apps/core/src/api` | REST `/api/v1`, SSE, MCP, static panel files, auth and the allow-list (REQ-ACC-003). |

Ports that `app` defines and `infra` implements: `NodeRuntime` (below), `Store` (repositories), `Clock`,
`AdapterSource`, and later `Notifier` (REQ-NOT-001). Tests swap each for a fake.

### NodeRuntime

The only way from `app` to containers. An in-process interface, not a network contract (ADR-0007). It speaks in
instances, not Docker terms:

- `list()`: Core's containers with their labels, state and health;
- `ensure(spec)`: create or replace an instance's container from an image, ports, volumes, env, limits, stop timeout;
- `start(id)`, `stop(id)` (signal, then kill after the stop timeout), `remove(id)`;
- `pull(image)` with progress;
- `logs(id, since)` as a stream with a cursor, `stdin(id, line)` (S3);
- `exec(id, argv)` for read-only commands, used by the update check and by dev mode (REQ-AG-005);
- `events()`: triggers only; truth comes from `list()` (S3).

Two implementations: `DockerRuntime` and `FakeRuntime` (in memory, scriptable: crash, hang, slow health).

## Key flows

### A command

```text
REST / MCP / scheduler ─► app command ─► instance queue (one at a time) ─► job (persisted) ─► NodeRuntime
                                                    │                          │
                                                    └─ desired state saved ────┴─► event bus ─► SSE, activity, outbox
```

A command saves the desired state first, then queues the work; the queue runs one step at a time per instance, so
two quick clicks end in the last state asked for (REQ-LC-006). A job is a row in SQLite with its steps and log, so a
Core restart mid-job resumes or fails it visibly instead of losing it.

### Reconcile

Runs on Core start, on a container event, and every 30 s `[A]`. For each instance: read desired state (SQLite) and
actual state (`list()`), ask `domain` for a plan, queue its steps. A container with Core's id and no instance row is
reported, never removed automatically. A `faulted` instance is left alone (REQ-LC-007).

### Core start

1. Copy `core.db` to `backups/core/pre-<version>-<time>.db` (`VACUUM INTO`).
2. Run Kysely migrations up. On failure, log and exit; games keep running.
3. Run the host doctor and log the result (REQ-OPS-006).
4. Reconcile, re-attaching to running containers without restarting them (REQ-LC-008).
5. Serve the API, SSE, MCP and panel.

### Updates

| Update | Trigger | Steps |
| --- | --- | --- |
| Game build | Scheduled update check (REQ-BK-004): `exec` the image's update check | Announce with players online, restart; the image updates the game on start. |
| Image | A Core release pins a new image version in an adapter | Pull, stop (save), replace the container with the same volumes, wait for health; on timeout put the old image back (REQ-LC-012). |
| Core | Operator: `docker compose pull && up -d` | Core start above. Games keep running (REQ-OPS-002). |

### Host shutdown and boot

From S4: game containers use restart policy `no` and their `StopTimeout` is the adapter's stop timeout, so Docker
stops them gracefully at shutdown; Core uses `unless-stopped` and, after boot, starts every instance whose desired
state is `running`. The host needs `live-restore` off and a `docker.service` stop timeout above the longest grace
period; the doctor checks both ([S4 note](../research/2026-12-07-s4-host-shutdown.md)).

## Instance state

From [ADR-0009](../decisions/0009-instance-states-secrets-api.md) (D4):

```text
not-installed ─► installing ─► stopped ⇄ starting ─► running ─► stopping ─► stopped
                                  ▲                     │
                                  └──── updating ◄──────┘          any ─► faulted (crash limit)
```

- `running` means the image's health check passes (REQ-LC-005); before that it is `starting`.
- `busy` is a badge from the active job, not a state.
- `faulted` is stored, survives restarts of Core and the host, and is cleared only by the Operator's start.

## Trust boundaries

| Boundary | Rule | Source |
| --- | --- | --- |
| Docker socket | Root on the host; only Core mounts it. | ADR-0003 |
| Panel, API, MCP | Loopback unless configured; allow-list of address ranges; `Host` and `Origin` checked. | REQ-ACC-003 |
| Operator | Password, session cookie. | REQ-ACC-002 |
| Agent | API token with scope `read` or `dev`; L3 actions never through MCP. | ADR-0010 |
| Secrets | SQLite file mode 600; env to containers; one redaction step on every output. | ADR-0009 |
| Game containers | Non-root, their own volumes; game admin ports (Palworld REST, RCON) never published. | [image contract](contracts/image.md) |
| Other Core | Different Core id; never touches the other's resources. | ADR-0007 |

## Data root

One host folder per Core, bind-mounted at `/data` in its container (REQ-OPS-001). Instance volumes are Docker named
volumes, not inside it.

```text
<data root>/
  core.db                        SQLite, mode 600 (data model)
  backups/core/                  snapshots before migrations
  adapters/<game-id>.json        local adapters, override built-ins (REQ-AD-002)
  backups/instances/<instance>/  delivered game backups (REQ-BK-001, NEXT)
```

Docker names: containers `gw-<core-id>-<instance>`, volumes `gw-<core-id>-<instance>-<volume>` `[A]`; all carry the
labels `io.github.vinh466.gamewarden.core=<core-id>` and `io.github.vinh466.gamewarden.instance=<instance id>`.
Names are for people and can be ambiguous (`gw-main-a-b-data`); ownership is decided only by the two labels. Core
refuses to start, stop, mount or remove anything whose labels are not its own, and skips volumes that do not exist
(M2-04).

## Observability and debugging

The levels of [ADR-0010](../decisions/0010-agent-access-and-mcp.md):

- **Logs.** One JSON line per event on stdout (Fastify's logger), with `requestId`, `jobId`, `instanceId` where they
  apply; read with `docker logs`.
- **Activity feed.** Every action with its actor (`operator`, `token:<name>`, `system`) and result (REQ-VIS-004).
- **Introspection.** `/api/v1/debug/*` and the matching MCP tools (REQ-AG-004). They read the same `app` state the
  panel does, never a separate copy.
- **Console history.** A ring buffer per instance in memory, refilled from Docker `logs` after a restart (S3).

## Testing seams

`domain` is tested alone; `app` with `FakeRuntime` and an in-memory store; `infra` against real SQLite and the
fake-game image; `api` with Fastify `inject()`. What only the host shows is watched there
([testing](../guides/testing.md)).

## Related

- [Data model](data-model.md)
- [Adapter manifest](contracts/adapter-manifest.md), [image contract](contracts/image.md), [API, SSE and MCP](contracts/api.md)
