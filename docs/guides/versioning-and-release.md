# Versioning and release

How GameWarden and its game images are versioned, hardened in CI and released. Carried from v1 docs/10 §3–§4 and
fitted to [ADR-0006](../decisions/0006-stack.md) (GitHub Container Registry, tags `<game>:<image-version>`) and
[ADR-0005](../decisions/0005-own-game-images.md) (our own images). The choices here were proposed by the agent on
2026-12-07 and accepted by the owner on 2026-12-15 ([P2 log](../plans/p2-architecture/log.md)); anything that
touches a contract or security goes through an ADR first ([ADR-0001](../decisions/0001-knowledge-system.md), threshold).

## Versions

Two kinds of product, each with its own [semver](https://semver.org/) line:

| Product | Version | Git tag | Image |
| --- | --- | --- | --- |
| GameWarden: Core and panel together | One product version | `vX.Y.Z` | `ghcr.io/vinh466/gamewarden/core:X.Y.Z` |
| One game image, and the fake game | Its own version per image | `images/<game>/vX.Y.Z` | `ghcr.io/vinh466/gamewarden/<game>:X.Y.Z` |

- Core and the panel never ship apart; the panel's version is the product's. Whether the panel is served by Core or
  by its own image is an architecture choice; either way it carries the product version.
- **Pre-1.0.** The product starts at `0.1.0`. While below 1.0, a release whose data contract is not
  "update in place" (below) bumps the minor; everything else bumps the patch. Pre-release suffixes (`-rc.N`) are
  allowed for release candidates. Breaking changes are expected while below 1.0 (owner, 2026-12-16,
  [ADR-0011](../decisions/0011-delivery-and-lean-ci.md)); the release notes say so, and worlds on game volumes are
  never part of the break.
- **Image versions.** An image's version moves when the image changes: a new variable, a changed stop or
  ready behaviour, a new base-image digest. A game update alone does not move it, since game files are downloaded at
  start onto a volume, not baked in ([S1 note](../research/2026-12-07-s1-game-images.md), facts 5 and 13).
- **Image tags.** Every release pushes the immutable `X.Y.Z` tag and moves `latest`. A published `X.Y.Z`
  is never overwritten. Every push to `main` moves `edge`, for Core and every published game image; the dev stack on
  the game host follows it (ADR-0011). The nested path `gamewarden/<game>` under the owner's namespace is accepted by GHCR `[A]`
  (common practice, not checked). How Core names an image (tag or digest) belongs to the adapter contract.

### Image metadata

Each image carries the [OCI annotation keys](https://github.com/opencontainers/image-spec/blob/main/annotations.md)
as labels, set at build time:

- `org.opencontainers.image.source`: the repository URL; GHCR uses it to link the package to the repository `[A]`;
- `org.opencontainers.image.revision`: the commit SHA it was built from;
- `org.opencontainers.image.version`: the image version (or product version for Core);
- `org.opencontainers.image.created`, `.licenses`, `.title`, `.description`;
- `io.github.vinh466.gamewarden.game.tested-build`: the game build id the release was walked through
  with (for Valheim the `buildid` of the app manifest, as in the S1 note). It is "tested with", not "contains":
  the game is downloaded at start. REQ-IMG-007 (`NEXT`) asks for this; the label costs nothing from the start.

## Database migrations

- **Forward only.** The development line moves forward; there is no downgrade of the product and no rollback of the
  database (v1 docs/10, lines 78–79 and 130–131; v1-ADR-0027). Core runs migrations up at start; a release never
  depends on a down migration.
- A failed release is fixed by the next release. Data safety comes from the release notes and, once REQ-BK-001
  exists, from backups.

### Release notes are the data contract

Every product release states one of (v1 docs/10, line 81):

- **Update in place:** pull and restart; data is kept as is.
- **Needs a step:** what to do before or after the update (a backup, a manual migration, a changed setting).
- **Clean start:** data cannot be carried over; say what is lost and how to keep worlds.

Game saves live on their own volumes (REQ-IMG-003) and are not part of Core's database, so a clean start of Core
should never lose a world; notes say so explicitly when it does. Image releases state the same contract for their
volumes. The notes are the GitHub Release body, drafted in the release pull request.

## CI hardening

Rules from v1 docs/10 (lines 68–74) that still apply:

- GitHub-hosted runners only. GitHub says self-hosted runners "should almost never be used for public repositories"
  ([GitHub docs: secure use](https://docs.github.com/en/actions/reference/security/secure-use), read 2026-12-07).
- Runner images pinned by name (`ubuntu-24.04`), not `-latest`.
- Actions pinned by full commit SHA, kept current by Dependabot. GitHub now also offers a workflow lockfile
  (`.github/workflows/actions.lock`, made by `gh actions-lock`) that it calls stronger than SHA pinning
  ([GitHub docs: lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles),
  read 2026-12-07); whether to adopt it is decided with the code CI.
- Default `permissions: contents: read`; a job that publishes raises only what it needs (`packages: write`,
  `id-token: write`, `attestations: write`).
- Release credentials live only in a protected `release` environment that only release tags can use. Pull-request
  workflows never see secrets.
- Branch protection on `main`: pull requests with the CI checks green; the owner may bypass.

## Supply chain

- **Checksums.** Any release asset that is not an image (a `compose.yaml`, an archive) is listed in `SHA256SUMS`
  attached to the release (v1 docs/10, line 92). Images are identified by digest.
- **Provenance attestations.** REQ-OPS-004 (provenance) is `NEXT`, not `MVP`
  ([operations](../product/requirements/operations.md#req-ops-004-provenance)). When it is built: attest each image by
  digest with `push-to-registry`, and each other asset, with GitHub's artifact attestations; anyone checks one with
  `gh attestation verify oci://ghcr.io/... -R vinh466/GameWarden`
  ([GitHub docs: attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations),
  read 2026-12-07). v1 also signed `SHA256SUMS` with its own key for self-update; that returns only with
  REQ-OPS-005 (`LATER`).
- **No Valve software in a published image.** A game image is published only after the change of
  [Q-010](../questions.md#q-010-may-a-published-image-contain-steamcmd): the image ships a bootstrap that downloads
  SteamCMD on first start; it holds no SteamCMD itself.
- Base images are pinned by digest ([ADR-0006](../decisions/0006-stack.md)); a new digest is a new image version.

## Cutting a release

A checklist. Core and the game images each have release workflows (below).

1. `main` is green and up to date; the tag will point at a commit on `main`.
2. Pick the version from the rules above; for an image, check Q-010's change is in it.
3. Write the release notes with the data contract (and for an image, the tested game build id). For Core, add
   `deploy/release-notes/vX.Y.Z.md`, or `deploy/release-notes/vX.Y.Z-rc.N.md` for a release candidate, in the format
   of [release notes](../../deploy/release-notes/README.md).
4. No walk-through gates the release (ADR-0011). If `edge` of this commit has run on the dev stack, say what was seen
   in the notes.
5. Open the release pull request (version bump, notes draft, and for Core the release notes file); merge it when CI is
   green.
6. Push the tag. The release workflow re-runs the CI gate on the tagged commit, builds, pushes the image by tag,
   attests it once REQ-OPS-004 is built, and creates the GitHub Release with the notes and any checksums. For Core
   that is a published release with the deploy files; for an image it is a draft the release manager completes and
   publishes (below).
7. Deliver and watch: the Operator pins the new version on the host and runs `docker compose pull && docker compose
   up -d` (REQ-OPS-002, -003); the owner and the agent watch it through the panel and MCP, run the
   [walk-through](testing.md#walk-throughs-with-a-real-game) steps it touches, and fix forward with the next release.
8. Log the release in the active plan's log.

### Core workflows

Two workflows, both on `ubuntu-24.04` with actions pinned by commit SHA:

- [`core-release.yml`](../../.github/workflows/core-release.yml), on a pushed tag `v*`. It:
  1. parses `vX.Y.Z` or `vX.Y.Z-rc.N` and refuses anything else; a release candidate never moves `latest`;
  2. checks that the tagged commit is on `main`, that `deploy/release-notes/vX.Y.Z.md` (for a candidate,
     `deploy/release-notes/vX.Y.Z-rc.N.md`) exists and its first line is one of the three data contract words, and
     that `ghcr.io/vinh466/gamewarden/core:X.Y.Z` does not exist yet (fails closed: anything but a clear "not found"
     from the registry stops it);
  3. re-runs the CI gate (`pnpm install --frozen-lockfile` and `pnpm check`) on the tagged commit;
  4. builds `apps/core/Dockerfile` for `linux/amd64` with `GW_VERSION`, `GW_REVISION`, `GW_CREATED` and the OCI
     labels, and pushes the version and, unless it is an rc, `latest` (`packages: write`);
  5. publishes the GitHub Release (not a draft, `contents: write`; a release candidate is marked pre-release and not
     Latest) with the notes file as body, the deploy files and `SHA256SUMS` of them. Release asset names cannot hold
     a path and GitHub renames ones starting with a dot, so the prod files are `compose.yaml` and `env.example`, and
     the dev files are `compose.dev.yaml` and `env.dev.example`.
- [`edge.yml`](../../.github/workflows/edge.yml), on every push to `main` touching `apps/**`, `packages/**`,
  `adapters/**`, `images/**`, `deploy/**`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`,
  `.github/workflows/edge.yml` or `.github/workflows/images-release.yml`, in concurrency group `edge` with
  cancel-in-progress. Job `core` builds and pushes `core:edge` with `GW_VERSION=edge-<short sha>`; job `images`
  builds and pushes `<game>:edge` for each name in the `PUBLISHABLE` list of `images-release.yml`, read from that
  file so the list has one home, and refuses `valheim` like `images-release.yml`. Both carry the same labels and
  build args as their release.

**Cutting Core `vX.Y.Z`**, after steps 1 to 5 above, from an up-to-date `main` (use `vX.Y.Z-rc.N` for a candidate):

```sh
git switch main && git pull --ff-only
git tag -a vX.Y.Z -m "GameWarden X.Y.Z"
git push origin vX.Y.Z
gh run watch "$(gh run list --workflow core-release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
```

Then deliver it with step 7 above; the owner creates tags.

### Game image workflows

Two workflows, both on the `ubuntu-24.04` runner with actions pinned by commit SHA:

- [`images.yml`](../../.github/workflows/images.yml), the image tier of [testing](testing.md#tiers): on every pull
  request and push to `main` that touches `images/**`, each directory `images/<name>/` with a `Dockerfile` gets a job
  that runs `shellcheck` on its `*.sh` files and `docker build`s it with the release's build args and labels (version
  `ci`). Nothing is run or pushed. A new image is picked up without editing the workflow.
- [`images-release.yml`](../../.github/workflows/images-release.yml), on a pushed tag `images/<game>/vX.Y.Z`. It:
  1. parses the tag and refuses anything but strict `X.Y.Z`: no `-rc.N` or other suffix, since every image release
     moves `latest` and a release candidate must not (test a candidate with a local build);
  2. refuses a game that is not opted in (below), and refuses `valheim` in any case;
  3. checks that the tagged commit is on `main`, that `images/<game>/Dockerfile` exists and its scripts pass
     `shellcheck`;
  4. refuses if `ghcr.io/vinh466/gamewarden/<game>:X.Y.Z` already exists (a published `X.Y.Z` is never overwritten);
     anything but a clear "not found" from the registry also stops it;
  5. builds for `linux/amd64` with `IMAGE_VERSION`, `IMAGE_REVISION` (the tagged commit) and `IMAGE_CREATED`, sets the
     OCI labels above also as labels, and pushes `X.Y.Z` and `latest`, logged in with `GITHUB_TOKEN` (`packages:
     write`). Buildx stores its minimal provenance with the image; GitHub artifact attestations wait for REQ-OPS-004;
  6. drafts the GitHub Release for the tag (a second job, `contents: write`) with the image, digest, pull command and
     the tested game build (the Dockerfile's `TESTED_BUILD`), and two TODO sections: the data contract and the
     walk-through result. The release manager fills them from the release pull request and publishes the draft. A
     draft, not a published release, because the data contract and the walk-through are a person's statement, not
     something the workflow can know.

`latest` moves to whatever was released last, so release an image's versions in order.

**Publish opt-in.** Only the images listed in `PUBLISHABLE` at the top of `images-release.yml` may be published;
today that is `palworld` and `fake-game`. Adding a name is a reviewed change to that file; `edge.yml` reads the same
list for its `edge` builds. `valheim` must not be added while its image installs SteamCMD at build time
([Q-010](../questions.md#q-010-may-a-published-image-contain-steamcmd)); the workflow refuses it even if it is listed.

**Cutting `images/palworld/v0.1.0`**, after steps 1 to 5 above, from an up-to-date `main`:

```sh
git switch main && git pull --ff-only
git tag -a images/palworld/v0.1.0 -m "palworld 0.1.0"
git push origin images/palworld/v0.1.0
gh run watch "$(gh run list --workflow images-release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
```

Then edit the draft release (data contract, walk-through), publish it, and do step 7 with
`docker pull ghcr.io/vinh466/gamewarden/palworld:0.1.0` and
`docker image inspect ghcr.io/vinh466/gamewarden/palworld:0.1.0 --format '{{json .Config.Labels}}'`.

**First publish of a game: make the package public.** GitHub's docs disagree on the visibility of a package that a
workflow creates with `GITHUB_TOKEN`: one page says it "inherits the visibility and permissions model of the
repository" ([publishing with Actions](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions)),
another that a linked package inherits access permissions "but not the visibility", and that a package scoped to a
personal account starts private ([access control and visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility));
both read 2026-12-15. So after the first release of each game, the owner opens the package
(`https://github.com/users/vinh466/packages/container/package/gamewarden%2F<game>` `[A]`, or the repository's
**Packages** list), and if it is private: **Package settings**, **Danger Zone**, **Change visibility**, **Public**.
GitHub warns that a public package cannot be made private again (same page). Public GHCR packages can be pulled
without signing in (same page).
