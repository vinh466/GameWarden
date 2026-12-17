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
