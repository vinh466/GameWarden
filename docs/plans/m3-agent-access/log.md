# M3 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** M3-02 done (ahead of M3, in parallel with M2-09): the host doctor (`Doctor` port, `infra/doctor.ts`)
  checks the Docker API version and socket, `live-restore`, the `docker.service` stop timeout from the drop-ins (last
  file wins) against the longest adapter stop timeout + 30 s, memory, disk and Core-id clashes; Core logs each non-ok
  check at start and `gw doctor` prints a table (exit 1 on a failure). On the dev machine it reported `live-restore`
  on, as the S4 spike found. Review (orchestrator, risk low): it ran before `listen` without a timeout, so a hung
  Docker socket could have kept Core from serving; now it runs after `listen`, never awaited, and every Docker call
  has 5 s. Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about 15 + 6 min).

- **2026-12-17.** Spec preflight for M3-01, M3-03 and M3-04: a Claude reviewer read the packets against the merged
  code and SDK 1.32.2. Main finds: the response redaction hook skips any reply that sets `cache-control: no-store`
  (fail-open; M3-03 replaces it with an explicit route flag), the setup token would reach a read token through the log
  ring, MCP had no auth mode that accepts a token POST, and `hijack()` bypasses the redaction hook and error handler.
  The orchestrator decided each ("Preflight additions" in the packets); M3-03 risk raised to medium.

- **2026-12-18.** M3-01 done: `infra/log.ts` gives Fastify a logger stream that parses every pino line, runs
  `redact()` on the object (so JSON-escaped secrets are caught), then writes it to stdout and an in-memory ring of 2000
  entries (strings capped at 4096 characters, entries deep-frozen, queries return copies; `level` is a minimum). A line
  that does not parse is replaced by a fixed "dropped" line, never written raw. The setup-token line goes to stdout
  only, checked before redaction. Log calls now carry `reqId`, `instanceId`, `jobId` or `actor` where Core has them.
  `secrets.docker.test.ts` types the seeded admin password into the console and checks every channel (stdout, both
  console streams, events, activity, every GET): the secret is absent everywhere and `••••` is present where the line
  travels; with identity redaction it fails. Review (Claude security, risk medium): approve with nits — ring entries
  were mutable by callers, plus three fail-closed nits; fixed in round 2. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 26 + 10 min).

- **2026-12-18.** M3-03 done: read-only `/api/v1/debug/*` for a session or a read token — `reconcile` (per instance
  desired, state, flags, container, crash, last plan, next restart; `container: null` with a redacted
  `runtimeError` when Docker fails), `queues`, `runtime/{id}` (the instance row first, both Core labels required; in
  infra every `Config.Env` value and every label value except the Core, instance and managed labels is masked),
  `config`, `doctor`, `logs` (the M3-01 ring; level and limit validated). Every Docker call has 5 s. The response
  redaction exception is now an explicit route flag `config: { revealsSecret: true }` on reveal and token creation,
  and only for replies under 400; before, any reply with `cache-control: no-store` skipped redaction (fail-open, found
  by the preflight). Security review (Claude): the `spec-hash` label, an unkeyed hash over the spec including secret
  values, reached read tokens and allowed offline guessing of a user-chosen password (the reviewer recovered one with a
  five-word list); fixed in round 2 with the label allow-list, guard-off checked. Worker: opencode `gw-worker`,
  `deepseek-v4.1-flash`, two rounds (about 25 + 10 min).

- **2026-12-18.** M3-04 done: `POST /mcp` serves a stateless Streamable HTTP MCP server (SDK 1.32.2, a new server and
  transport per request, closed when the client goes) with the twelve MVP read tools (instances, jobs, activity,
  console tail as a copy of the ring, reconcile state, queues, the masked runtime inspect, config, doctor, Core logs).
  A new auth mode `token` accepts only a bearer token (a session cookie is ignored); every outgoing message passes
  `redactSecrets()` because hijacked replies skip the response hook; every `tools/call` writes `mcp.call` with actor
  `token:<name>`, from the tool wrapper so a client that disconnects still leaves a row, and only registered tool
  names are recorded. `/.well-known/*` answers 404. `docs/ops/agent-access.md` covers tokens and the Claude Code and
  opencode set-up (checked against opencode 2.5.1). Security review (Claude): the raw client tool name went into
  activity (a 1 MiB prompt-injection channel to other agents), no audit row on disconnect, a wrong opencode flag;
  fixed in round 2. The orchestrator ran it against a real Core with a real read token (initialize, tools/list,
  two calls, 401 without a token, audit rows). Worker: opencode `gw-worker`, `deepseek-v4.1-flash`, two rounds (about
  22 + 11 min).
