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
page explains where adapters live and links to the generated file instead of listing the fields (ADR-0001,
principle 7).

## Where adapters live

- Built-in: `adapters/<game-id>/adapter.json` in this repository, copied into the Core image.
- Local: `<data root>/adapters/<game-id>.json`; overrides a built-in with the same id (REQ-AD-002).
- An invalid manifest is rejected with the path of the bad field (REQ-AD-001).

## Fields

The fields and their validation rules are defined by `AdapterManifest` in
[`packages/contracts/src/adapter.ts`](../../../packages/contracts/src/adapter.ts) and published in
[`packages/contracts/generated/adapter.schema.json`](../../../packages/contracts/generated/adapter.schema.json). This
page does not restate them (ADR-0001, principle 7).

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
  "secrets": [{ "key": "adminPassword", "env": "ADMIN_PASSWORD", "generate": { "length": 24 } }],
  "stop": { "timeoutSeconds": 150 },
  "readiness": { "timeoutSeconds": 900 },
  "console": { "stdin": false },
  "commands": { "updateCheck": ["gw-update-check"], "players": ["gw-players"], "announce": ["gw-announce"] }
}
```
