# Versioning and release

How GameWarden and its game images are versioned, hardened in CI and released. Carried from v1 docs/10 §3–§4 and
fitted to [ADR-0006](../decisions/0006-stack.md) (GitHub Container Registry, tags `<game>:<image-version>`) and
[ADR-0005](../decisions/0005-own-game-images.md) (our own images). Choices marked **proposal** were made by the agent
on 2026-12-07 and are reversible by the master or the owner; anything that touches a contract or security goes
through an ADR first ([ADR-0001](../decisions/0001-knowledge-system.md), threshold).

## Versions

Two kinds of product, each with its own [semver](https://semver.org/) line:

| Product | Version | Git tag (proposal) | Image (proposal) |
| --- | --- | --- | --- |
| GameWarden: Core and panel together | One product version | `vX.Y.Z` | `ghcr.io/vinh466/gamewarden/core:X.Y.Z` |
| One game image, and the fake game | Its own version per image | `images/<game>/vX.Y.Z` | `ghcr.io/vinh466/gamewarden/<game>:X.Y.Z` |

- Core and the panel never ship apart; the panel's version is the product's. Whether the panel is served by Core or
  by its own image is an architecture choice; either way it carries the product version.
- **Pre-1.0 (proposal).** The product starts at `0.1.0`. While below 1.0, a release whose data contract is not
  "update in place" (below) bumps the minor; everything else bumps the patch. Pre-release suffixes (`-rc.N`) are
  allowed for release candidates.
- **Image versions (proposal).** An image's version moves when the image changes: a new variable, a changed stop or
  ready behaviour, a new base-image digest. A game update alone does not move it, since game files are downloaded at
  start onto a volume, not baked in ([S1 note](../research/2026-12-07-s1-game-images.md), facts 5 and 13).
- **Image tags (proposal).** Every release pushes the immutable `X.Y.Z` tag and moves `latest`. A published `X.Y.Z`
  is never overwritten. The nested path `gamewarden/<game>` under the owner's namespace is accepted by GHCR `[A]`
  (common practice, not checked). How Core names an image (tag or digest) belongs to the adapter contract.

### Image metadata

Each image carries the [OCI annotation keys](https://github.com/opencontainers/image-spec/blob/main/annotations.md)
as labels, set at build time:

- `org.opencontainers.image.source`: the repository URL; GHCR uses it to link the package to the repository `[A]`;
- `org.opencontainers.image.revision`: the commit SHA it was built from;
- `org.opencontainers.image.version`: the image version (or product version for Core);
- `org.opencontainers.image.created`, `.licenses`, `.title`, `.description`;
- **proposal:** `io.github.vinh466.gamewarden.game.tested-build`: the game build id the release was walked through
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
volumes. **Proposal:** the notes are the GitHub Release body, drafted in the release pull request.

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

A checklist, not a script; scripts come with the code CI.

1. `main` is green and up to date; the tag will point at a commit on `main`.
2. Pick the version from the rules above; for an image, check Q-010's change is in it.
3. Write the release notes with the data contract (and for an image, the tested game build id).
4. Run the walk-throughs the release touches on the dev machine ([testing](testing.md#walk-throughs-with-a-real-game));
   record the results and the game build id in the notes.
5. Open the release pull request (version bump, notes draft); merge it when CI is green.
6. Push the tag. The release workflow re-runs the CI gate on the tagged commit, builds, pushes the image by tag,
   attests it once REQ-OPS-004 is built, and creates the GitHub Release with the notes and any checksums.
7. Check the result where it lands: pull the tag from GHCR on a clean machine and compare its digest and labels;
   for the product, `docker compose pull && docker compose up -d` brings the new version up (REQ-OPS-002, -003).
8. Log the release in the active plan's log.
