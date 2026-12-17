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

The zod schema in [`packages/contracts/src/adapter.ts`](../../../packages/contracts/src/adapter.ts) is the source: the
JSON Schema is generated from it by `pnpm gen` and published as
[`packages/contracts/generated/adapter.schema.json`](../../../packages/contracts/generated/adapter.schema.json). This
page explains the field groups and links to the generated schema instead of listing fields (ADR-0001, principle 7).

## Fields

- `image` — the container image repository and the pinned version or digest (REQ-LC-003).
- `ports` — the ports the game server exposes; `default` is the host port (REQ-LC-001).
- `settings`, `secrets` — what the Operator can change and what Core generates or asks for (REQ-AD-003, REQ-AD-005).
- `resources` — minimum and recommended memory and the default memory limit (REQ-LC-011).
- `backups` — the game's own backup paths and its save paths, relative to the data volume (REQ-BK-001).
- `schedules` — the recommended daily restart time and update check interval (REQ-BK-004).
- `console.stdin` — whether the game reads commands from stdin (REQ-VIS-002).
- `commands` — image commands Core may run with `exec` ([image contract](image.md#proposed-additions)).

The schema also defines the adapter's id, name, support level, constant environment variables, volumes, and stop and
readiness timeouts.

Not in v2: hooks (REQ-AD-008, `LATER`), settings files (REQ-AD-004, `NEXT`), mods. Each is added as an optional
field when its requirement is built.

### Checked by Core but not expressible in the JSON Schema

- At least one volume has purpose `data`.
- Setting keys are unique, secret keys are unique, a setting key never equals a secret key, and env names are unique
  across `env`, `settings` and `secrets`.
- A setting's `default` matches its `type`; a numeric default stays within `min` and `max`; an `enum` setting needs
  options and its default is one of them.

### Loader rules

- Built-in adapters live at `adapters/<game-id>/adapter.json` in this repository and are copied into the Core image.
- Local adapters live at `<data root>/adapters/<game-id>.json` and override a built-in with the same id (REQ-AD-002);
  the local directory may not exist.
- The file name must equal the manifest's `id`; for a built-in, its folder name must equal the `id`.
- An invalid manifest is rejected with the path of the bad field (REQ-AD-001); an invalid local adapter is reported
  and the built-in stays.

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
  "secrets": [{ "key": "adminPassword", "env": "ADMIN_PASSWORD", "generate": { "length": 24 } }],
  "stop": { "timeoutSeconds": 150 },
  "readiness": { "timeoutSeconds": 900 },
  "console": { "stdin": false },
  "commands": { "updateCheck": ["gw-update-check"], "players": ["gw-players"], "announce": ["gw-announce"] }
}
```
