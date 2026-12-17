# M1 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M1-01 done: root pnpm workspace, TypeScript, ESLint with the layer rule (a `domain` → `infra` import
  fails lint, shown in the PR), Prettier, Vitest projects `unit` and `docker`, `@gamewarden/contracts`,
  `@gamewarden/core` with `infra/ids.ts` and tests. Deviation: `types: ["node"]` in `tsconfig.base.json`; the
  conventions page now says so. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, one round, about 6 min; review
  by the orchestrator, no findings.
