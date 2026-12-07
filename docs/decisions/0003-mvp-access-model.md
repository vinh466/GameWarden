---
id: ADR-0003
title: MVP access model — one Operator, panel on LAN or VPN only
status: accepted
date: 2026-12-07
deciders: owner
supersedes: none
sources:
  - archive/v1/PRD.md
  - docs/questions.md
  - docs/plans/p1-product-reframe/log.md
---

# ADR-0003: MVP access model — one Operator, panel on LAN or VPN only

## Context

- GameWarden does not manage network reachability. Core and game servers bind to addresses the operator configures,
  and the operator handles the network to the players (owner, 2026-12-07,
  [Q-001](../questions.md#q-001-how-do-friends-reach-a-linux-host)). Such an address may be public.
- Core mounts the Docker socket, which is root-equivalent on the host (PRD §9). A panel open to the internet would
  put root on the host behind one login.
- PRD §4 named the person who runs the host "Owner", and a friend role "Friend-Operator". The owner now calls the
  person who runs the host "người vận hành" (operator), so one word would have two meanings
  ([Q-008](../questions.md#q-008-persona-names)).
- PRD §7.1 planned F-ACC-1..4 (first-run account, login, allowed address ranges, API tokens) for the MVP and roles
  with per-server scope (F-ACC-5) for phase 5.

## Options

On names (Q-008):

1. **Operator for the host person; friend roles Admin / Moderator / Player.** Matches the owner's own word.
2. **Keep Owner; roles Owner / Admin / Operator / Player** as in PRD §7.1. Fewer renames, but clashes with the
   owner's word.

On exposure (Q-009):

1. **LAN or VPN only by design.** Bind to loopback by default; accept requests only from configured address ranges;
   a public address is unsupported and documented as such. Small MVP.
2. **Safe on a public address in the MVP.** TLS, stronger login protection, the Docker socket behind a proxy. Much
   more MVP work.

## Decision

By the owner on 2026-12-07.

1. **Names.** Option 1: "Người chạy host là Operator, role của friends đổi thành Admin / Moderator / Player (MVP chi
   làm Operator th)" ("the person who runs the host is Operator; friends' roles become Admin / Moderator / Player;
   the MVP only does Operator"). The MVP has a single role, **Operator**. Admin, Moderator and Player come later.
2. **Exposure.** Option 1: "a nhé". The panel and API are for a LAN or VPN: Core binds to loopback unless the
   operator configures another address, and accepts requests only from configured address ranges. Running the panel
   on a public address is unsupported. Hardening for a public address is a `LATER` requirement.

## Consequences

- The glossary (P1) defines **Operator** as the person who runs the host and the only MVP role; **Admin**,
  **Moderator** and **Player** as friend roles. "Owner" in the PRD's access requirements reads as "Operator".
  "Owner" in this repository's docs still means the product owner who decides.
- PRD §7.1: F-ACC-1 creates the Operator account; F-ACC-3 keeps an allow-list, with ranges configured by the operator
  rather than VPN ranges; F-ACC-5 becomes Operator / Admin / Moderator / Player and stays out of the MVP.
- The MVP has no TLS of its own; Q-004 (HTTPS inside the VPN) stays open.
- Hardening for a public address (TLS, Docker socket proxy, stronger login protection) becomes a `LATER`
  requirement in P1, and needs a new ADR that supersedes this one.
