---
id: contract-adapter-manifest
title: Adapter manifest contract v2
status: draft
date: 2026-12-16
sources:
  - docs/decisions/0008-adapter-and-image-contract.md
  - docs/product/requirements/adapters.md
  - docs/product/games/palworld.md
---

# Adapter manifest contract v2

An adapter is one JSON file that describes a game to Core ([ADR-0008](../../decisions/0008-adapter-and-image-contract.md)).
"v2" because v1 had its own adapter format; nothing of it is kept.

Once `packages/contracts` exists, its zod schema is the source: the JSON Schema is generated from it and published,
and this page explains the fields and links to the generated file instead of listing them (ADR-0001, principle 7).
Until then the list below is the draft that code starts from.

## Where adapters live

- Built-in: `adapters/<game-id>/adapter.json` in this repository, copied into the Core image.
- Local: `<data root>/adapters/<game-id>.json`; overrides a built-in with the same id (REQ-AD-002).
- An invalid manifest is rejected with the path of the bad field (REQ-AD-001).

## Fields (draft)

| Field | Meaning |
| --- | --- |
| `schemaVersion` | `2`. |
| `id`, `name` | Game id (`palworld`) and display name. |
| `supportLevel` | L0 to L3 ([glossary](../../product/glossary.md)). |
| `image` | Repository and pinned version or digest (REQ-LC-003). |
| `ports[]` | Name, container port, protocol, default host port, whether it is published. |
| `volumes[]` | Name, mount path, purpose (`server` or `data`). |
| `settings[]` | Key, type, default, labels and help in `en` and `vi`, the environment variable it sets (REQ-AD-003, REQ-AD-005). |
| `secrets[]` | Key, environment variable, how to generate it (for example a password of a given length). |
| `stop.timeoutSeconds` | Grace before a kill; Palworld 150. |
| `readiness.timeoutSeconds` | How long `starting` may last before the start fails. |
| `resources` | Minimum and recommended memory, default memory limit (REQ-LC-011). |
| `backups` | Paths of the game's own backups and its saves inside the data volume (REQ-BK-001). |
| `schedules` | Recommended restart time and update check interval (REQ-BK-004). |
| `console.stdin` | Whether the game reads commands on stdin (fake game `true`, Palworld `false`) (REQ-VIS-002). |
| `commands` | Image commands Core may run with `exec`: `updateCheck`, `players`, `announce`, each an argv array ([image contract](image.md#proposed-additions)). |

Not in v2: hooks (REQ-AD-008, `LATER`), settings files (REQ-AD-004, `NEXT`), mods. Each is added as an optional
field when its requirement is built.

## Example (shape only)

```json
{
  "schemaVersion": 2,
  "id": "palworld",
  "name": "Palworld",
  "supportLevel": "L2",
  "image": { "repository": "ghcr.io/vinh466/gamewarden/palworld", "version": "0.1.0" },
  "ports": [{ "name": "game", "container": 8211, "protocol": "udp", "default": 8211, "publish": true }],
  "volumes": [
    { "name": "server", "mountPath": "/opt/palworld", "purpose": "server" },
    { "name": "data", "mountPath": "/data", "purpose": "data" }
  ],
  "settings": [
    { "key": "serverName", "type": "string", "default": "Friends", "env": "SERVER_NAME",
      "label": { "en": "Server name", "vi": "Tên server" } }
  ],
  "secrets": [{ "key": "adminPassword", "env": "ADMIN_PASSWORD", "generate": { "password": 24 } }],
  "stop": { "timeoutSeconds": 150 },
  "readiness": { "timeoutSeconds": 900 },
  "console": { "stdin": false },
  "commands": { "updateCheck": ["gw-update-check"], "players": ["gw-players"], "announce": ["gw-announce"] }
}
```
