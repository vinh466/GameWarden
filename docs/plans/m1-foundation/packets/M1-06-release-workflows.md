# M1-06: Core release and `edge` workflows

- **Milestone:** [M1](../plan.md) · **Depends on:** M1-02, M1-05 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-OPS-003, REQ-IMG-001
- **Branch:** `feat/m1-06-release-workflows`

## Goal

A tag `vX.Y.Z` publishes `core:X.Y.Z` and a GitHub Release with the deploy files; every push to `main` refreshes
`core:edge` and the published game images' `edge`; the fake game becomes a published image.

## Read first

- [ADR-0011](../../../decisions/0011-delivery-and-lean-ci.md): Decision.
- [Versioning and release](../../../guides/versioning-and-release.md): Versions, CI hardening, Game image workflows.
- `.github/workflows/images-release.yml`: copy its checks (tag parsing, commit on `main`, refuse an existing version).

## Paths

`.github/workflows/core-release.yml`, `.github/workflows/edge.yml`, `.github/workflows/images-release.yml`
(`PUBLISHABLE` gains `fake-game`), `deploy/release-notes/README.md`, `images/fake-game/README.md`,
`docs/guides/versioning-and-release.md`.

## Spec

- **`core-release.yml`**, on tags `v*`:
  1. Parse `vX.Y.Z` or `vX.Y.Z-rc.N`; anything else fails. A release candidate does not move `latest`.
  2. The tagged commit is on `main`; `deploy/release-notes/vX.Y.Z.md` exists (its first line names the data contract:
     `Update in place`, `Needs a step` or `Clean start`); `ghcr.io/vinh466/gamewarden/core:X.Y.Z` does not exist yet.
  3. Re-run the gate: `pnpm install --frozen-lockfile && pnpm check`.
  4. Build `apps/core/Dockerfile` for `linux/amd64` with `GW_VERSION=X.Y.Z`, `GW_REVISION=<sha>`; push `X.Y.Z` (and
     `latest` unless rc). `permissions: packages: write` on this job only.
  5. Second job (`contents: write`): publish (not draft) the GitHub Release with the notes file as body, attaching
     `deploy/compose.yaml`, `deploy/.env.example`, `deploy/dev/compose.yaml`, `deploy/dev/.env.example`,
     `deploy/dev/systemd/*` and `SHA256SUMS` of those files.
- **`edge.yml`**, on push to `main` touching `apps/**`, `packages/**`, `adapters/**`, `images/**`, `deploy/**` or
  `pnpm-lock.yaml`: job `core` builds and pushes `core:edge` with `GW_VERSION=edge-<short sha>`; job `images` builds
  and pushes `<game>:edge` for each name in the `PUBLISHABLE` list of `images-release.yml` (read it from that file,
  so the list has one home). `concurrency: edge`, cancel in progress.
- Same hardening as the other workflows: `ubuntu-24.04`, actions pinned by SHA, `persist-credentials: false`.
- `deploy/release-notes/README.md`: the file format, with the three data contract words.
- Guide: add Core to "Cutting a release" (release notes file, tag, deliver) and describe both workflows next to the
  image workflows.
- `images/fake-game/README.md`: pull from `ghcr.io/vinh466/gamewarden/fake-game`.

## Tests

None in code. The workflows run after merge.

## Done when

- `pnpm check` passes; the PR shows the workflow files.
- After merge (checked by the owner or reviewer): `edge.yml` pushed `core:edge`, `palworld:edge`, `fake-game:edge`.
- Owner: tags `images/fake-game/v0.1.0`, then the milestone release `v0.1.0` ([plan](../plan.md#release)).

## Out of scope

- Signing and attestations (REQ-OPS-004, `NEXT`).
