---
id: glossary
title: Glossary
status: draft
date: 2026-12-07
sources:
  - archive/v1/PRD.md
  - docs/decisions/0003-mvp-access-model.md
---

# Glossary

One vocabulary for docs, code and the panel. Living. A term marked `[A]` is the agent's proposal and may change while
P1 triages PRD §6 and P2 designs the system.

## People and roles

| Term | Meaning | Source |
| --- | --- | --- |
| **Owner** | The product owner, who decides product, risk and ADRs. Used only in this repository's docs, never in the product. | ADR-0001 |
| **Operator** | The person who runs the host and GameWarden on it; the only role in the MVP. | ADR-0003 |
| **Admin** | A trusted friend who may create servers, change settings, manage mods and restore backups. `LATER`. | ADR-0003 |
| **Moderator** | A friend who may restart a stuck server, run `save` and take a backup. `LATER`. | ADR-0003 |
| **Player** | Any friend: sees whether a server is up and how to connect. `LATER`. | ADR-0003 |

## System

| Term | Meaning | Source |
| --- | --- | --- |
| **Host** | The one Ubuntu Linux machine with Docker that GameWarden and its game servers run on. | Q-002 |
| **Core** | The single backend service (Node.js). Owns all state and decisions; talks to the Docker Engine. | PRD §6 |
| **Panel** | The web UI (React), served to the operator on a LAN or VPN. | ADR-0003 |
| **Data root** | The host folder of one Core: its database, local adapters and backups; instance volumes are Docker volumes. | [overview](../architecture/overview.md#data-root) |
| **Core id** | The name of one Core on the host (`main` for prod, `dev` for the dev stack); every container and volume it creates carries it as a label, and a Core touches only its own. | ADR-0007 |
| **Prod stack, dev stack** | The two Compose projects on the game host: `gamewarden` (pinned release, the friends' servers) and `gamewarden-dev` (`edge`, for trying builds and debugging). | ADR-0011 |
| **Channel** | Which image tag a stack follows: a release `X.Y.Z`, `latest`, or `edge` (every push to `main`). | ADR-0011 |
| **Introspection** | Read-only views of Core's inner state for the Operator and agents, over `/api/v1/debug/*` and MCP. | ADR-0010 |
| **Dev mode** | A time-boxed switch the Operator turns on so an agent's `dev` token gets live-debugging tools. | ADR-0010 |

## Games and servers

| Term | Meaning | Source |
| --- | --- | --- |
| **Game** | A title with a dedicated server, such as Valheim or Palworld. Its facts live in `docs/product/games/`. | ADR-0001 |
| **Adapter** | Declarative data describing how to install, configure, run, stop and observe one game. | PRD §6 |
| **Image** | The container image a game server runs from; GameWarden builds and maintains one per game, usable on its own. | ADR-0005 |
| **Instance** | One game server created from an adapter, such as `palworld-main`; runs as one container with its own volumes (game files, saves). | PRD §6, REQ-IMG-003 |
| **Desired state** | `running` or `stopped`, set by a user. Core converges the instance's actual state to it. | PRD §6 |
| **Job** | A long operation (install, update, backup, restore, mod sync) with progress, log and cancel. | PRD §6 |
| **Support level** | How far GameWarden supports a game: L0 guide only; L1 install, run, stop; L2 plus a settings form; L3 plus mods and game integration. | PRD §6 |
| **Provider** | A shared integration: a mod source, a game's API, a notification channel. `[A]` | PRD §6 |
| **Game fact** | A checked fact about a game's dedicated server, `GF-<GAME>-NNN`, with its source and the build it was checked against. | ADR-0001 |

Instance states (PRD §6) are design, not vocabulary; they are in the
[architecture overview](../architecture/overview.md#instance-state).
