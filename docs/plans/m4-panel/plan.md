# M4 — Panel

## Goal

The Operator runs everything from a browser, on a phone too, in English or Vietnamese: first run, sign-in, the
dashboard, creating servers, each server's page with its console, jobs, activity and settings.

## Scope

- In: the packets below.
- Out: schedules and image update controls (added by M5-02 and M5-03 to the pages built here); friend roles
  (REQ-ACC-005, `LATER`).

## Requirements

REQ-ACC-001, REQ-ACC-002, REQ-ACC-004 (UI), REQ-AD-003, REQ-LC-001, REQ-LC-003, REQ-LC-004, REQ-LC-010, REQ-VIS-001
to REQ-VIS-005, REQ-OPS-006 (UI), REQ-QUAL-002, REQ-QUAL-003, REQ-QUAL-004, REQ-QUAL-007.

## Packets

| Packet | Goal | Depends on | Size | State |
| --- | --- | --- | --- | --- |
| [M4-01](packets/M4-01-panel-scaffold.md) | Panel scaffold, i18n, generated client, served by Core | M2-09 | M | done (2026-12-17) |
| [M4-02](packets/M4-02-auth-live.md) | First run, sign-in, live data, connection banner | M4-01, M2-10 | M | done (2026-12-18) |
| [M4-03](packets/M4-03-dashboard.md) | Dashboard with actions | M4-02 | M | done (2026-12-18) |
| [M4-04](packets/M4-04-create-instance.md) | Create a server from an adapter | M4-03 | M | done (2026-12-18) |
| [M4-05](packets/M4-05-instance-page.md) | Server page: overview, console, settings, secrets, delete | M4-04 | L | done (2026-12-18) |
| [M4-06](packets/M4-06-jobs-activity-settings.md) | Jobs, activity, tokens and doctor | M4-03, M3-03 | M | done (2026-12-18) |
| [M4-07](packets/M4-07-e2e-quality.md) | End-to-end, accessibility, phone checks (on demand) | M4-05, M4-06 | M | done (2026-12-18) |

M4 can start once M2 is done, in parallel with M3. Inside M4: M4-01, M4-02, M4-03, then M4-04 and M4-06 in
parallel, then M4-05, M4-07.

## Release

`v0.4.0`. Owner: tag; open the dev stack's panel over the VPN or an SSH tunnel and walk the main path.

## Done when

- Every packet is done; CI green; `pnpm test:e2e` passed on the dev machine for the release commit.
- The owner has used the dev stack's panel on a phone and a desktop (noted in the [M4 log](log.md)).

## Log

See [log.md](log.md).
