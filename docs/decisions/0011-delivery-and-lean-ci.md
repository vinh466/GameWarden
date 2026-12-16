---
id: ADR-0011
title: Delivery by host pull, a dev stack on the game host, and a lean CI
status: accepted
date: 2026-12-16
deciders: owner
supersedes: none
sources:
  - docs/guides/versioning-and-release.md
  - docs/guides/testing.md
  - docs/research/2026-12-07-s4-host-shutdown.md
  - https://docs.github.com/en/actions/reference/security/secure-use
---

# ADR-0011: Delivery by host pull, a dev stack on the game host, and a lean CI

## Context

- Game images already ship: a tag `images/<game>/vX.Y.Z` builds and pushes an immutable `X.Y.Z` and `latest` to GHCR
  and drafts a release; CI lints and builds every image but never runs one
  ([versioning and release](../guides/versioning-and-release.md)). Core has no release flow yet.
- GitHub says self-hosted runners should almost never be used for public repositories
  ([secure use](https://docs.github.com/en/actions/reference/security/secure-use)); the repository is public.
- The game host is a separate Ubuntu machine ([Q-011](../questions.md#q-011-which-machine-is-the-game-host-and-when-is-a-real-reboot-tested)).
- The owner asked for the deploy and delivery flow of Core and images: "tiếp theo là về flw deploy và deliivery cho
  cả core lẫn image" ("next, the deploy and delivery flow for both Core and the images") (owner, 2026-12-16).
- Then, on the agent's proposal: a dev stack on the game host "2. đong ý" ("agreed"), and: "đây là sản phẩm cho nội bộ
  của tôi và là giai đoạn develop nên có thể breaking change nhé nên đặt tâm lý là vậy" ("this is my internal product
  and it is in development, so breaking changes are fine; expect that") and "việc CI check có thể bỏ qua các thứ kho
  bắt hay check thực tế hiệu quả hơn thì đừng đê CI, chúng ta sẽ có flow release -> tôi delivery -> chạy luôn -> tôi và
  bạn quan sát debug thẳng trên host luôn, ưu tiện nhanh hiệu quả luôn" ("CI can skip what is hard to catch or better
  checked for real; don't put those in CI. Our flow is release → I deliver → it runs → you and I observe and debug
  straight on the host; prioritise fast and effective") (owner, 2026-12-16).

## Options

1. **GitHub pushes to the host** (a self-hosted runner or SSH deploy keys). Fast, but puts a credential to the host in
   a public repository's CI.
2. **The host pulls.** Prod by hand, the dev stack on a timer. No credential leaves the host.
3. **Heavy CI gates before a release** (container, e2e and real-game runs). Catches more before release, slow, and
   flaky where the runner differs from the host.
4. **Lean CI, observe on the host.** Fast; problems that only the host shows are found there, with the agent watching
   through MCP ([ADR-0010](0010-agent-access-and-mcp.md)).

## Decision

Options 2 and 4, by the owner on 2026-12-16 (quotes above).

- **Channels.** Core and every published game image get `X.Y.Z` and `latest` from release tags, and `edge` from every
  push to `main`. Core's tag is `vX.Y.Z`; its image holds Core, the panel and the built-in adapters
  ([ADR-0007](0007-single-host-modular-core.md)).
- **The host pulls; GitHub never reaches the host.** No deploy secret exists.
- **Prod stack.** Compose project `gamewarden`, Core id `main`, pinned to an `X.Y.Z`. The Operator updates it with
  `docker compose pull && docker compose up -d` (REQ-OPS-002).
- **Dev stack.** Compose project `gamewarden-dev` on the same game host, Core id `dev`, its own data folder and port,
  image `core:edge`, pulled by a systemd timer. Its instances run with a memory limit by default and stop after a set
  idle time, so they never take the friends' server's memory. Fault injection is on there and off in prod.
- **Core start.** Snapshot the database, run forward-only migrations, run the host doctor, reconcile without
  restarting any game, then serve. A failed migration leaves Core down and the games up.
- **Breaking changes are allowed** while below 1.0. Release notes still state the data contract, and worlds live on
  game volumes that a clean start of Core never touches.
- **CI gates only cheap, deterministic checks:** typecheck, lint with the layer rule, unit, database, API and
  container tests (the fake game), image builds, generated contracts fresh, `check-docs`. Panel end-to-end runs,
  screenshots and real-game walk-throughs are not CI gates and do not block a release.
- **Release, then observe.** A release goes out when CI is green; the Operator delivers it; the owner and the agent
  watch it on the host through the panel and MCP, and fix forward with the next release.

## Consequences

- [Testing](../guides/testing.md) and [versioning and release](../guides/versioning-and-release.md) change to match.
- The image workflow gains an `edge` push on `main`, and Core gets a release workflow: a follow-up packet, with the
  code CI.
- An image update by Core replaces the container and keeps its volumes; if the new one is not healthy in time, Core
  puts the previous image back (REQ-LC-012).
- The dev stack shares the game host's CPU, RAM and disk with the friends' server; its limits are the guard `[A]`
  that they are enough, checked on the host.
- Bugs that only show on the host can reach the friends' server; trying a release on the dev stack first, the version
  pin in prod and, from `NEXT`, the backups before risky steps (REQ-BK-002) are the safety net.
