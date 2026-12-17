# Testing

How GameWarden is tested: which tier a test belongs to, where it runs, and how a pull request proves a change. Carried
from v1 docs/10 §2 and fitted to the stack of [ADR-0006](../decisions/0006-stack.md). Budgets, names and labels below
are agent proposals (2026-12-07), reversible by the master or the owner; the tools are fixed by ADR-0006.

## Placement rule

A test runs in CI when it runs on a GitHub-hosted runner with:

- no real game and no SteamCMD download (REQ-QUAL-006);
- no change to the machine beyond its own throwaway files, containers and volumes;
- no secrets, and no network beyond package registries and base images.

Everything else is a step of a manual walk-through, or is watched on the game host after a release. A CI test that
turns flaky because of the runner moves out of CI instead of being fought.

CI stays lean ([ADR-0011](../decisions/0011-delivery-and-lean-ci.md), owner, 2026-12-16): it gates only cheap,
deterministic checks. What is hard to catch in CI or better checked for real is found on the host, where the owner
and the agent watch a release through the panel and MCP, and fixed forward. Logic around host-bound behaviour stays testable in CI by
keeping that behaviour behind a port with a fake (v1 docs/10, lines 25 and 49).

## Tiers

| Tier | Covers | Tool | Runs | Budget |
| --- | --- | --- | --- | --- |
| Unit | Pure logic: state machine, restart policy with a fake clock, config rendering, adapter manifest validation, permission checks, version comparison | Vitest | Dev machine + CI | Suite < 30 s |
| Database | Repository code and migrations on a real SQLite file | Vitest, `node:sqlite` through our Kysely adapter | Dev machine + CI | Suite < 60 s |
| API | Routes, auth, validation, error codes, the OpenAPI document | Vitest, Fastify `inject()` | Dev machine + CI | Suite < 60 s |
| Container | Core against real containers of the fake game: create, start, readiness, console, stdin, stop, crash, hang, log flood, events | Vitest, Docker Engine API, fake-game image | Dev machine + CI | Suite < 5 min |
| Image | Each image builds; the fake game passes its behaviour table | `docker build`, Vitest | Dev machine + CI | < 5 min per image |
| Panel e2e | First run, create, start, live console, stop, sign out, against Core with the fake game | Playwright | Dev machine, on demand; not a CI gate | < 5 min |
| Walk-through | A real game end to end: install, join, save, stop, update, reboot | By hand, with the agent watching over MCP | Game host after a release (dev stack first when it helps); never CI | As long as it takes |

Notes per tier:

- **Database.** One temporary file per test file under the OS temp folder, removed after; the same pragmas and the
  single connection Core uses ([S2 note](../research/2026-12-07-s2-sqlite-driver.md), facts 2 and 5). Every
  migration runs up from an empty database and from the previous release's schema. Down migrations, where the code
  keeps them, run here too; a release never relies on them ([versioning](versioning-and-release.md#database-migrations)).
- **API.** `inject()` needs no open port. The Docker port is a fake here; real containers belong to the container tier.
- **Container.** GitHub's `ubuntu-24.04` runner image ships Docker Server 28.0.4 and Compose 2.38.2
  ([runner-images readme](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md),
  image 20261129.29.1, read 2026-12-07); standard Linux runners have 4 vCPU, 16 GB RAM and 14 GB SSD and are free for
  public repositories ([GitHub docs: runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners),
  read 2026-12-07). Not `ubuntu-slim`: it runs unprivileged and does not support Docker-in-Docker (same page).
- **Image.** Game images are built in CI (`.github/workflows/images.yml`; Valheim is skipped while it is `LATER`) but never run there: running it downloads SteamCMD and the game
  (REQ-IMG-001 acceptance asks only for the build).
- **Panel e2e.** The REQ-QUAL-007 accessibility check and the REQ-QUAL-003 string check run in this tier or as unit
  tests; which one is decided with the panel scaffold `[A]`.
- **Node 26.** CI installs it with `setup-node`. On a dev machine without Node 26, run the tiers in `node:26-slim`
  with the folder mounted, as [spike S2](../../spikes/s2/README.md) does (`docker-run.sh`).

REQ-QUAL-005 (secrets never in logs or responses) is a test in the API and container tiers: seed a secret, grep the
output.

## The fake game

[images/fake-game](../../images/fake-game/README.md) is the test double for every container behaviour. It needs no
download and starts in seconds. Its README is the reference for its environment, volumes and health check; in short,
it reads one command per line on stdin:

- `save`: writes the world file, keeps running;
- `exit`: saves, exits 0;
- `crash`: exits 1 without saving;
- `hang`: ignores stdin and stop signals, turns unhealthy, ends only by `SIGKILL` (137 after `docker stop`);
- `spam`: prints a burst of log lines.

`SIGTERM` or `SIGINT` saves and exits 0. A new container behaviour (a new stop path, a new log pattern) is added to
the fake game first, then tested against it. Tests write to stdin with `docker run -i` or the Engine API's attach;
with `docker attach` always use `--sig-proxy=false` ([S1 note](../research/2026-12-07-s1-game-images.md), fact 3).

## Walk-throughs with a real game

Run with Palworld (the MVP game) on the game host after a release that touches an image, an adapter, stop or update
behaviour: on the dev stack when the change is risky, otherwise straight on prod while watching
([ADR-0011](../decisions/0011-delivery-and-lean-ci.md)). A walk-through does not block a release. Before Core exists,
image walk-throughs still run on the dev machine. Record the result, the game build id and "measured locally on the dev
machine" in the pull request or the release notes, not in this guide. Never use `-public 1`, `-publiclobby` or anything that lists
the dev machine on a public server list without the owner's yes. The walk-through steps are written with the
adapter contract and the first milestone (P3), as their own doc.

## Docker on a shared machine

The dev machine runs other projects' stacks. Every test, spike and walk-through that uses Docker:

- names every container, volume, network and Compose project with a prefix: `gw-test-` for tests, `gw-<spike>-` for
  spikes (as `gw-s1-` and `gw-s2-` did), `gw-dev-` for walk-throughs;
- puts the label `io.github.vinh466.gamewarden.owner=<test|spike|dev>` on everything it creates, and removes only
  what carries its own prefix and label (containers and volumes made by a test Core carry its Core id `test-…`
  instead, and are removed by that id);
- runs throwaway containers with `--rm`; never runs `docker system prune`, `docker volume prune`, `docker image
  prune` or `docker compose ... --remove-orphans`, and never stops or removes anything it did not create;
- publishes ports on `127.0.0.1` only, with an ephemeral host port (`-p 127.0.0.1::<port>`) unless a fixed one is
  needed, and checks a fixed port is free first;
- labels every timing and resource number "measured locally on the dev machine" with the machine's CPU, RAM and
  Docker version, as the S1 and S2 notes do. Numbers for the target host are measured there.

CI runners are not shared, but tests follow the same rules so they run unchanged on the dev machine.

## How a pull request proves a change

1. The checks are green: typecheck, lint, every CI tier above, generated contracts fresh (ADR-0001, principle 7), and
   `node scripts/check-docs.ts`.
2. A new behaviour has a test at the lowest tier that can catch it; a bug fix has a test that failed before it.
3. Panel changes include a screenshot when the change is visual; the 1280 px and 390 px widths (REQ-QUAL-002) are
   checked on the host when it is easier there.
4. Walk-through steps run after the release, on the host; the release notes or the plan log say which ran, with the
   game build id.
5. The description has the `Docs:` line and names each worker, its effort and its rounds
   ([working with agents](working-with-agents.md)).
