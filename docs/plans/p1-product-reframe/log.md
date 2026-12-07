# P1 log

Append-only. Newest last.

- **2026-12-07.** Owner: Core's database is SQLite with Kysely ("dùng sqlite + kysely nhé"). Recorded as
  [ADR-0002](../../decisions/0002-sqlite-kysely.md).
- **2026-12-07.** Owner, on [Q-001](../../questions.md#q-001-how-do-friends-reach-a-linux-host): "k quan tâm cái
  này nữa, cơ bản là bind vào IP vào người vận hành tự lo network đến player" ("not a concern any more; basically
  bind to an IP, and the operator handles the network to the players"). GameWarden does not manage VPNs or player
  reachability; Core and game servers bind to an IP address the operator configures. PRD §5's VPN row no longer
  constrains the host.
- **2026-12-07.** Owner, on [Q-002](../../questions.md#q-002-which-host): "chạy trên linux ubuntu, có thể chạy thử ở
  dây luôn" ("run on Linux Ubuntu; can try it out right here"). The target host is Ubuntu Linux. Development and
  trial runs may use the owner's development machine: Ubuntu 26.04 LTS, Docker 29.6.1 (checked with `lsb_release`
  and `docker version` on 2026-12-07). Trials there use their own containers, volumes and ports and never touch the
  owner's other running stacks `[A]`.
- **2026-12-07.** Owner, on [Q-006](../../questions.md#q-006-panel-from-v1-code-or-a-clean-scaffold): "scaffold mới
  với thiết kế tham khảo cũng được" ("a new scaffold, with the design as a reference, is fine"). The panel is a clean
  React scaffold; v1's panel design (v1 docs/07, v1 docs/11) is a reference, not code to port.
- **2026-12-07.** Owner, on [Q-008](../../questions.md#q-008-persona-names): "Người chạy host là Operator, role của
  friends đổi thành Admin / Moderator / Player (MVP chi làm Operator th)". On
  [Q-009](../../questions.md#q-009-must-the-panel-be-safe-on-a-public-address): "a nhé". Both recorded as
  [ADR-0003](../../decisions/0003-mvp-access-model.md).
- **2026-12-07.** Owner, on the proposals for PRD §1–4: "ok hết §1–4" ("all of §1–4 is ok"). Verdicts set in the
  plan: §1–3 upgrade, §4 keep.
- **2026-12-07.** Owner, on what the new direction is: "ý là việc chuyên sang đôi tượng host là linnux, runner là các
  c container game dedicated, chúng ta có thể phải viết imgane hoạc dùng image phổ biến và quản lý chúng á" ("I mean
  the switch to a Linux host as the target, with the runners being dedicated-game-server containers; we may have to
  write images or use popular images and manage them"). Each game server runs as a container; whether GameWarden
  builds its own images or manages popular community images is added to
  [Q-005](../../questions.md#q-005-one-generic-game-image-or-one-per-game), still open.
- **2026-12-07.** Owner, on the vision, ADR-0004 and PRD §6: "ok hết, §6 upgrade, merge luôn". ADR-0004 and
  `vision.md` accepted; §6 verdict upgrade.
- **2026-12-07.** Owner, delegation: "bạn quyết các quyết định mà giả định tốt đc đi, còn gì chặn MVP thì báo tôi"
  ("you make the decisions that can be well assumed; tell me whatever blocks the MVP"). From now on in P1 the agent
  sets verdicts and resolves questions where a good, reversible assumption exists, marking each as decided by the
  agent with its reason. It still asks the owner on: anything that blocks the MVP, T3 changes (contracts, identity,
  security, data schema, new services; working-with-agents guide), and changes to the vision.
- **2026-12-07.** Agent, under the delegation: verdicts set for PRD §5, §7.1–§7.10, §8–§12 and all 20 v1 docs;
  requirements written for eleven areas with tiers; Valheim and Palworld game files written from v1 facts, all `[A]`
  on Linux; v1 harvest closed as a research note; Q-004 resolved as deferred to REQ-ACC-006. Read by two `scout`
  workers at effort `low`.
- **2026-12-07.** Agent: MVP blocker raised to the owner: Q-005 (image per game) blocks REQ-LC-002 and REQ-LC-003.
  Proposed: settle it by research note S5 and spike S1 in P2, then an ADR. Not a blocker for the MVP: Q-003 (name
  and licence) and Q-007 (Valheim save layout, backups are `NEXT`).
- **2026-12-07.** Owner, on Q-005: "có thể theo hướng các image docker sẽ là các sản phẩm có thể ta đầu tư nghiên cứu
  lẫn học hỏi từ các image có sẳn, ở đây ta tự duy trì nó phù hợp cho platform của ta lẫn cho cộng đồng muốn dùng image
  cũng đc". Recorded as [ADR-0005](../../decisions/0005-own-game-images.md); vision amended; new requirements area
  [images](../../product/requirements/images.md).
- **2026-12-07.** Owner, on the licence (Q-003): "xài MIT đi" ("use MIT"). `LICENSE` added. The product name stays open.
- **2026-12-07.** Owner, on backups: "backup tạm chưa cần làm, nếu tính đc thì chừa ra" ("no need to build backups for
  now; if it can be planned for, leave room"). Backups stay `NEXT`; the MVP leaves room: saves on their own volume
  (REQ-IMG-003) and save paths in the adapter (REQ-AD-001).
- **2026-12-07.** Agent, under the delegation: verdicts for v1 docs 10–13 (10 and 11 upgrade, 12 and 13 later), read
  in full from `vinh466/GameWarden_V1@f670ec4` by one `scout` worker at effort `low`. Their rules already have homes in
  the requirement areas; the test, release and versioning rules go to guides in P2.
- **2026-12-07.** Agent: P1 closed. Every PRD section and v1 doc has a verdict. Left open on purpose, neither blocks
  the MVP: Q-003 (product name; "GameWarden" until then) and Q-007 (Valheim save layout, settled by spike S1 in P2).
