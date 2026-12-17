# M5-06: Adapters on the labelled images

- **Milestone:** [M5](../plan.md) · **Depends on:** M5-01, M5-03, and the owner's image tags `images/palworld/v0.2.0`
  and `images/fake-game/v0.2.0` · **Size:** S · **Risk:** medium
- **Requirements:** REQ-AD-001, REQ-LC-012
- **Branch:** `feat/m5-06-adapters-0-2-0`

## Goal

The repository's adapters use the images that carry the commands and the contract label, and Core requires the label.

## Read first

- [Image contract](../../../architecture/contracts/image.md) row 10 and the commands.
- [Adapter manifest](../../../architecture/contracts/adapter-manifest.md): `image.version`, `commands`.
- The M5-01 and M5-03 entries in the [M5 log](../log.md).

## Paths

`adapters/palworld/adapter.json`, `adapters/fake-game/adapter.json`, `apps/core/src/app/jobs/install.ts` (and the
image update job's contract check), their tests, `docs/architecture/contracts/image.md`.

## Spec

- Before starting: `docker manifest inspect ghcr.io/vinh466/gamewarden-palworld:0.2.0` and the same for the fake game
  succeed anonymously; otherwise stop (blocked: the owner has not tagged the images).
- Both adapters: `image.version` `0.2.0` and `commands` `{ updateCheck: ["gw-update-check"], players: ["gw-players"],
  announce: ["gw-announce"] }`.
- The contract label becomes required: an image without it is refused with `image-contract` (install and update).
  Image contract row 10 says so.

## Tests

- Install test: a missing label is refused; label `1` accepted. Guard-off check in the report.
- `pnpm test:docker` with the published `0.2.0` fake game image pulled once.

## Done when

- `pnpm check` and `pnpm test:docker` pass.

## Out of scope

- Updating running servers to `0.2.0` (the owner does that through the panel's image update, M5-03).
