# M1-01: Workspace scaffold

- **Milestone:** [M1](../plan.md) · **Depends on:** none · **Size:** M · **Risk:** low
- **Requirements:** REQ-QUAL-006
- **Branch:** `feat/m1-01-workspace`

## Goal

A pnpm workspace with TypeScript, ESLint (with the layer rule), Prettier and Vitest, where `pnpm check` passes on a
first small module with tests.

## Read first

- [Code conventions](../../../architecture/conventions.md): all of it.
- [ADR-0012](../../../decisions/0012-mvp-toolchain-and-dependencies.md): Decision table.

## Paths

`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc.json`,
`.prettierignore`, `vitest.config.ts`, `.nvmrc`, `.gitignore`, `packages/contracts/**`, `apps/core/**`.

## Spec

1. Root `package.json`: `"private": true`, `"type": "module"`, `"packageManager": "pnpm@12.29.0"`,
   `"engines": { "node": ">=26.13" }`. Dev dependencies, exact versions: `typescript 6.0.3`, `eslint 10.17.0`,
   `typescript-eslint 8.76.0`, `prettier 3.10.3`, `vitest 5.1.2`, `@types/node 26.6.12`.
2. Scripts as in the conventions table. Until later packets fill them: `gen` and `gen:check` print
   `nothing to generate` and exit 0; `test:docker` runs `vitest run --project docker --passWithNoTests`;
   `build:fake-game` runs `docker build -t gamewarden-fake-game:test images/fake-game`; `dev` and `build` print
   `not yet` and exit 0. `check` runs, in order: `typecheck`, `lint`, `format:check`, `test`, `gen:check`,
   `node scripts/check-docs.ts`.
3. `pnpm-workspace.yaml`: `packages: ['apps/*', 'packages/*']`.
4. `tsconfig.base.json` with the options of the conventions' TypeScript section. Each package has a `tsconfig.json`
   that extends it and includes `src` and `test`. `typecheck` runs `tsc -p <pkg>` for each package.
5. `packages/contracts/package.json`: name `@gamewarden/contracts`, `"type": "module"`,
   `"exports": { ".": "./src/index.ts" }`, dependency `zod 4.6.7`. `src/index.ts` exports nothing yet but a
   `CONTRACTS_VERSION = 1` constant.
6. `apps/core/package.json`: name `@gamewarden/core`, `"type": "module"`, dependency
   `"@gamewarden/contracts": "workspace:*"`. Create the folders of the conventions layout with one real module:
   `apps/core/src/infra/ids.ts` exporting `slugify(name: string): string` (lowercase, `[^a-z0-9]+` → `-`, trimmed of
   `-`, at most 32 characters) and `randomId(): string` (16 characters of base32 `a-z2-7` from `crypto.randomBytes`).
   `apps/core/src/main.ts` logs nothing and exits 0 for now (`export {}`).
7. `eslint.config.js` (flat): `typescript-eslint` `recommendedTypeChecked` with `projectService: true`; rules
   `@typescript-eslint/no-explicit-any: error`, `@typescript-eslint/consistent-type-imports: error`,
   `@typescript-eslint/no-floating-promises: error`, `no-console: error` in `apps/core/src` except `cli.ts`, `gen.ts` and `healthcheck.ts`. The layer
   rule: one config block per folder of the conventions' Layers table using `no-restricted-imports` `patterns`
   (for example `domain` forbids `**/app/**`, `**/infra/**`, `**/api/**`, `node:*`).
8. `.prettierrc.json`: `{ "printWidth": 120, "singleQuote": true, "trailingComma": "all" }`; `.prettierignore` covers
   `docs/`, `archive/`, `images/`, `spikes/`, `**/generated/**`, `pnpm-lock.yaml`.
9. `vitest.config.ts`: projects `unit` (`**/*.test.ts`, excluding `**/*.docker.test.ts` and `spikes/**`) and
   `docker` (`**/*.docker.test.ts`, `testTimeout: 120_000`, `fileParallelism: false`). `test` runs
   `vitest run --project unit`.
10. `.nvmrc`: `26`. `.gitignore` adds `node_modules/`, `.data/`, `dist/`, `coverage/`, `.tmp*/`.

## Tests

- `apps/core/src/infra/ids.test.ts`: `slugify('Palworld Main!')` is `palworld-main`; length capped at 32; `randomId()`
  is 16 characters of `[a-z2-7]` and two calls differ.

## Done when

- `pnpm install` then `pnpm check` pass on Node 26.
- Adding `import '../infra/ids.ts'` to a file in `apps/core/src/domain/` makes `pnpm lint` fail (show it in the PR, then
  remove the import).

## Out of scope

- CI workflow (M1-02), Fastify (M1-03), the panel (M4-01).
