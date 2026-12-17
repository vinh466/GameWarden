# M2-05: Instance queues, job runner, event bus, activity

- **Milestone:** [M2](../plan.md) · **Depends on:** M1-04, M2-04 · **Size:** L · **Risk:** high
- **Requirements:** REQ-LC-006, REQ-VIS-003, REQ-VIS-004
- **Branch:** `feat/m2-05-queue-jobs`

## Goal

The machinery every command runs on: one serialized queue per instance, persisted jobs with steps, logs, retries and
cancel, typed events, and the activity feed.

## Read first

- [Lifecycle](../../../architecture/lifecycle.md): §6 queue, §7 jobs (the general rules, not each kind), §10 events and
  activity.
- [API](../../../architecture/contracts/api.md#events): Events (payload shapes).
- [M1-04](../../m1-foundation/packets/M1-04-database.md): the `instance`, `job`, `job_log`, `activity` columns.

## Paths

`packages/contracts/src/events.ts`, `apps/core/src/app/{queue.ts,events.ts,activity.ts,jobs/runner.ts,jobs/types.ts,locks.ts}`,
`apps/core/src/app/ports.ts` (add `Store` interfaces), `apps/core/src/infra/db/repos/{instances.ts,jobs.ts,activity.ts}`,
tests.

## Spec

- **Events** (`contracts/src/events.ts`): zod schemas and a union type `CoreEvent` for `hello`, `instance.updated`,
  `instance.removed`, `job.updated`, `job.log`, `activity.created`. `app/events.ts`: `EventBus` with
  `emit(event)` and `subscribe(fn): () => void`; a throwing subscriber is logged and never breaks `emit`.
- **Store ports** in `ports.ts`: `InstanceStore` (`get`, `list`, `insert`, `update(id, patch)`, `delete`),
  `JobStore` (`insert`, `update`, `appendLog`, `get` with log, `list(filter)`, `listUnfinished`), `ActivityStore`
  (`insert`, `list(filter)`); implemented in `infra/db/repos/*` with row ↔ object mapping (ISO dates ↔ `Date`, JSON
  columns, 0/1 ↔ boolean).
- **Activity** `record({ actor, action, instanceId?, jobId?, result: 'ok'|'failed', details? })`: id, `at` from the
  clock, insert, emit `activity.created`. `details` passes `redact()`.
- **Queue** `InstanceQueues` (`queue.ts`), lifecycle §6:
  - `enqueueConverge(instanceId)`, `enqueueJob(instanceId, job)`, `cancelQueued(instanceId)`, `snapshot()` (per
    instance: running item, waiting items; for `debug/queues`).
  - Items run one at a time per instance (a promise chain per instance); a failing item is logged and the next runs.
  - `converge` is coalesced: not added when one is already waiting for that instance.
  - The converge handler is injected (`setConvergeHandler(fn)`), so M2-06 provides it.
- **Locks** `locks.ts`: `downloadLock`, a one-slot async semaphore (`acquire(signal): Promise<release>`).
- **Job runner** `runner.ts`:
  - `createJob({ instanceId, kind, actor })` inserts `queued` and emits `job.updated`; `runJob(job, steps, opts)` where
    `steps: Array<{ name: string; run(ctx): Promise<void> }>` and `ctx = { log(line), progress(pct), signal, attempt }`.
  - Sets `running`, `step`, `progress`; `ctx.log` appends `job_log` (sequence per job; after 2000 lines, drop further
    lines and write one `… N lines dropped` at the end) and emits `job.log`.
  - Retries: `opts.retries` and `opts.backoffSec[]`; on a failed attempt wait on the clock, increment `attempt`,
    restart from `opts.retryFromStep`. Final failure: `failed` with `error_code` (an `AppError` code, else
    `internal`) and `error_message`; writes activity `job.failed`.
  - `cancel(jobId)`: a queued job becomes `cancelled` and never runs; a running job's `AbortController` aborts and the
    job ends `cancelled` when its step returns or throws an abort error.
  - `markInterrupted()`: every `queued`/`running` job → `failed`, `error_code: core-restarted` (lifecycle §7).
  - Each job emits `job.updated` on every state, step or progress change (progress at most once per second).

## Tests

- `queue.test.ts` (fake handler, fake clock): three `enqueueConverge` while one runs → exactly one more runs; jobs run in
  enqueue order; two instances run concurrently; a throwing item does not block the next; `cancelQueued` drops waiting
  items.
- `jobs/runner.test.ts`: success path states and events; retry after 15 s on the fake clock then success with
  `attempt` 2; final failure writes `job.failed` activity; cancel queued; cancel running via signal; 2001 log lines →
  2000 kept plus the dropped line; `markInterrupted`.
- `infra/db/repos/*.db.test.ts`: round trips with dates, JSON and booleans; job list filters.

## Done when

- `pnpm check` passes.

## Out of scope

- What each job kind does (M2-06); reconcile triggers (M2-07).
