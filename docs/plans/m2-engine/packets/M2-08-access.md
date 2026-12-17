# M2-08: Access: allow-list, first run, sessions, tokens

- **Milestone:** [M2](../plan.md) · **Depends on:** M2-05 (activity) · **Size:** L · **Risk:** medium (security)
- **Requirements:** REQ-ACC-001, REQ-ACC-002, REQ-ACC-003, REQ-ACC-004
- **Branch:** `feat/m2-08-access`

## Goal

Nobody outside the allowed ranges reaches Core; the first Operator is created with a one-time token; the Operator signs
in with a session; scripts and agents use read-only tokens.

## Read first

- Requirements REQ-ACC-001 to REQ-ACC-004 in [access](../../../product/requirements/access.md).
- [API](../../../architecture/contracts/api.md): Rules, Errors, the auth rows of Endpoints.
- [Configuration](../../../architecture/configuration.md): `GW_BIND`, `GW_ALLOW`, `GW_PUBLIC_HOST`.
- [ADR-0010](../../../decisions/0010-agent-access-and-mcp.md): tokens and scopes.

## Paths

`apps/core/src/api/{auth.ts,routes/setup.ts,routes/auth.ts,routes/tokens.ts}`, `apps/core/src/app/access.ts`,
`apps/core/src/infra/passwords.ts`, `apps/core/src/infra/db/repos/{operator.ts,sessions.ts,tokens.ts}`,
`apps/core/src/cli.ts`, `apps/core/package.json` (`@fastify/cookie 11.1.6`), `packages/contracts/src/api/access.ts`,
`packages/contracts/generated/openapi.json`, tests.

## Spec

- **Allow-list** (an `onRequest` hook on every route, `/mcp` and static files included): parse `GW_ALLOW` into a
  `net.BlockList`; allow when the client address is in it, is loopback, or equals the request socket's local address;
  otherwise `403 forbidden-address`. `Host` check: allowed when it is an IP literal, `localhost`, or `GW_PUBLIC_HOST`
  (port ignored); otherwise `403 forbidden-address` with a message naming the host.
- **Passwords** (`infra/passwords.ts`): `scrypt` N 16384, r 8, p 1, 64-byte key, 16-byte salt; stored as
  `scrypt$16384$8$1$<salt base64>$<hash base64>`; verify with `timingSafeEqual`.
- **First run** (`app/access.ts`): at startup, if no operator exists, create a 24-character token, store its scrypt hash
  in setting `setup_token`, and log at `warn`: `First-run setup token: <token>` (the one secret logged on purpose).
  `GET /setup` → `{ needed }`. `POST /setup { token, username (3–32), password (≥ 12) }` creates the operator, deletes
  the setting, starts a session; a wrong token → `401 unauthenticated`; after setup → `409 setup-done`.
- **Sessions**: cookie `gw_session` = 32 random bytes base64url, `HttpOnly`, `SameSite=Strict`, `Path=/`; the
  `session` row id is its sha256 hex; expiry 14 days, extended on use (write `last_seen_at` at most once an hour).
  `POST /auth/login` → cookie; `POST /auth/logout` deletes the row and clears the cookie; `GET /auth/me` →
  `{ kind: 'operator', username }` or `{ kind: 'token', name, scope }`.
- **Throttle**: per client address, 5 failed logins in 15 min → `429 too-many-attempts` with `retryAfterSec` until 15
  min after the first failure; a success clears the count. Activity `operator.login` / `operator.login-failed`.
- **CSRF**: as in the API Rules.
- **Tokens**: `gw_` + 32 base62 characters; stored as sha256 hex; scope `read` only in the MVP (the schema accepts
  only `read`); shown once on create; `last_used_at` written at most once a minute; revoked → `401`.
  Activity `token.created`, `token.revoked`.
- **Route guard**: each route declares `config.auth: 'public' | 'any' | 'session'`. `any`: session, or a token on
  `GET`/`HEAD`; `session`: session only (a token gets `403 forbidden`). Missing or bad credentials → `401`.
- **CLI**: `gw token create --name <name> [--scope read]` (prints the token once), `gw token revoke <name>`,
  `gw operator reset-password` (prints a new random 20-character password and deletes all sessions). The CLI opens the
  database itself.

## Tests

- `auth.api.test.ts` (`inject` with `remoteAddress`): `203.0.113.5` → 403, `192.168.1.10` → 200, loopback → 200;
  `Host: evil.example` → 403.
- `setup.api.test.ts`: needed → true; wrong token 401; right token creates and signs in; the same token again → 409.
- `login.api.test.ts`: five wrong passwords then a sixth → 429; a cross-origin POST with the cookie → `403 csrf`;
  logout then `GET /auth/me` → 401.
- `tokens.api.test.ts`: a read token gets 200 on a test `GET` route marked `any`, 403 on a test route marked `session`
  and 403 on a `POST` to an `any` route;
  revoked → 401; the token value is never in a list response.
- `passwords.test.ts`; `cli.test.ts` for `token create` and `reset-password` against a temporary database.

## Done when

- `pnpm check` passes.

## Out of scope

- The panel's setup and login pages (M4-02); `dev` scope (REQ-AG-005, `NEXT`).
