---
id: ADR-0012
title: MVP toolchain, dependencies and pinned versions
status: accepted
date: 2026-12-17
deciders: owner
supersedes: none
sources:
  - docs/decisions/0006-stack.md
  - docs/research/2026-12-07-s2-sqlite-driver.md
  - docs/research/2026-12-07-s3-docker-engine-api.md
  - docs/plans/p3-mvp-plan/plan.md
---

# ADR-0012: MVP toolchain, dependencies and pinned versions

## Context

- ADR-0006 fixed the stack and left exact versions to the lockfile and the UI kit to the panel scaffold. The build is
  handed to an implementing agent in another session (owner, 2026-12-17; [P3 log](../plans/p3-mvp-plan/log.md)), so
  every dependency and version is decided before the first packet, not by the implementer.
- Checked on 2026-12-17 with `npm view <name> version license` (latest): pnpm 12.29.0, typescript 7.0.2 and 6.0.3,
  fastify 5.12.10, fastify-type-provider-zod 7.0.0, @fastify/swagger 9.10.0, @fastify/static 11.0.0, @fastify/cookie
  11.1.6, zod 4.6.7, kysely 0.29.9, @modelcontextprotocol/sdk 1.32.2, croner 11.1.0, react and react-dom 19.3.1, vite
  8.4.4, @vitejs/plugin-react 6.3.1, @tanstack/react-router 1.171.0, @tanstack/router-plugin 1.170.1,
  @tanstack/react-query 5.108.7, @mantine/core and @mantine/hooks 9.9.1, openapi-typescript 7.13.0, openapi-fetch
  0.17.0, vitest 5.1.2, eslint 10.17.0, typescript-eslint 8.76.0, prettier 3.10.3, @types/node 26.6.12 (all MIT);
  @playwright/test 1.66.0 (Apache-2.0); @axe-core/playwright 4.14.1 (MPL-2.0); @types/react 19.3.4 and
  @types/react-dom 19.3.0 (MIT; the `react` package declares no types of its own).
- typescript-eslint 8.76.0 declares the peer `typescript >=4.8.4 <6.1.0` (`npm view … peerDependencies`), so
  TypeScript 7 cannot be used with it yet.
- Node 26.13.1 runs a `.ts` entry that imports a workspace package (symlinked, `exports` pointing at `src/index.ts`)
  with type stripping and no flags (checked by the agent on the dev machine, 2026-12-17). The Node 26 install on the dev
  machine has no `corepack` binary.
- `node:26-trixie-slim` exists on Docker Hub, index digest
  `sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818` (`docker buildx imagetools inspect`,
  2026-12-17).

## Options

1. **Few dependencies, built-ins first** (below). Less to learn and update; a little more of our own code (password
   hashing, CSRF, rate limit, i18n) that is small and tested.
2. **A plugin for each concern** (`@fastify/rate-limit`, `@fastify/csrf-protection`, an i18n library, a cron
   library…). Less own code, more versions to track.

## Decision

Option 1. Proposed by the agent and accepted by the owner on 2026-12-17: "ok duyệt ADR-0012, merge rồi chạy M1 luôn"
("ok, ADR-0012 approved; merge, then run M1").

| Concern | Choice | Version (exact pin) |
| --- | --- | --- |
| Runtime | Node.js 26 LTS; Core runs its `.ts` files directly (type stripping), no build step | `engines.node >=26.13` |
| Package manager | pnpm, installed with `npm i -g` (no corepack) | `packageManager: pnpm@12.29.0` |
| Language | TypeScript, strict, typecheck only (`tsc --noEmit`) | `typescript 6.0.3` |
| API | Fastify, zod type provider, OpenAPI document | `fastify 5.12.10`, `fastify-type-provider-zod 7.0.0`, `@fastify/swagger 9.10.0`, `@fastify/static 11.0.0`, `@fastify/cookie 11.1.6`, `zod 4.6.7` |
| Database | `node:sqlite` with our adapter under Kysely (S2) | `kysely 0.29.9` |
| Docker | Our thin client on `node:http` (S3) | none |
| Logs | Fastify's built-in pino | via fastify |
| MCP | Official SDK, streamable HTTP transport inside Fastify | `@modelcontextprotocol/sdk 1.32.2` |
| Schedules | croner, for time-zone-aware daily times | `croner 11.1.0` |
| Passwords, tokens | `node:crypto` (`scrypt`, `randomBytes`, `timingSafeEqual`) | none |
| CSRF, login throttle | `SameSite=Strict` cookie, `Origin` check, JSON-only bodies; an in-memory counter | none |
| Panel | React, Vite, TanStack Router (file routes) and Query, Mantine | `react 19.3.1`, `react-dom 19.3.1`, `@types/react 19.3.4`, `@types/react-dom 19.3.0`, `vite 8.4.4`, `@vitejs/plugin-react 6.3.1`, `@tanstack/react-router 1.171.0`, `@tanstack/router-plugin 1.170.1`, `@tanstack/react-query 5.108.7`, `@mantine/core 9.9.1`, `@mantine/hooks 9.9.1` |
| API client | Types generated from the OpenAPI document, typed fetch | `openapi-typescript 7.13.0`, `openapi-fetch 0.17.0` |
| i18n | Our typed dictionaries: `vi` must have every key of `en`, checked by the compiler | none |
| Tests | Vitest; Playwright and axe on demand (not a CI gate, ADR-0011) | `vitest 5.1.2`, `@playwright/test 1.66.0`, `@axe-core/playwright 4.14.1` |
| Lint, format | ESLint flat config with typescript-eslint; layer rule with `no-restricted-imports`; Prettier | `eslint 10.17.0`, `typescript-eslint 8.76.0`, `prettier 3.10.3` |
| Node types | | `@types/node 26.6.12` |
| Core image | `node:26-trixie-slim` pinned by digest, `tini`, non-root | digest above |

Rules: versions are exact (no `^` or `~`) in every `package.json`; `pnpm-lock.yaml` is committed; adding or
upgrading a dependency is a change to this table (a new ADR that supersedes this one, or a dated line in the build
log for a patch upgrade).

## Consequences

- No JavaScript is emitted for Core: code uses only erasable TypeScript (`erasableSyntaxOnly`; no `enum`, no
  `namespace`, no parameter properties) and imports with `.ts` extensions.
- The panel is built by Vite into static files that Core serves.
- `@axe-core/playwright` is MPL-2.0; it is a dev dependency only and is never shipped in an image.
- TypeScript 7 waits for typescript-eslint support; moving is a version bump in this table.
