# M4 log

Append-only. Newest last. One entry per packet done or release: date, packet, what was built, deviations and why,
follow-ups.

- **2026-12-17.** Spec preflight for M4-01 to M4-03 (with notes for M4-04 and M4-06): a Claude reviewer built a
  throwaway panel with the pinned versions and found, among others, that `moduleResolution: nodenext` silently turns
  router types into `any`, that Vite's string proxy breaks Core's CSRF check, and that `EventSource` stops for good on
  a 502. The orchestrator decided each ("Preflight additions" in the packets); no new dependency (a small toaster on
  Mantine core instead of `@mantine/notifications`).
