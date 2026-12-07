---
id: vision
title: GameWarden vision, goals, non-goals and personas
status: accepted
date: 2026-12-07
sources:
  - archive/v1/PRD.md
  - docs/decisions/0004-vision.md
  - docs/decisions/0005-own-game-images.md
  - docs/plans/p1-product-reframe/plan.md
---

# Vision

Changed only through an ADR ([ADR-0001](../decisions/0001-knowledge-system.md)). Current: [ADR-0004](../decisions/0004-vision.md),
amended by [ADR-0005](../decisions/0005-own-game-images.md).
Terms are defined in the [glossary](glossary.md).

## Problem

An operator hosts Steam dedicated game servers (Valheim, Palworld, later others) for a small group of friends. By
hand this means SteamCMD commands, editing each game's config files, keeping a console open, and copying save folders.
Nothing is recorded, every game is different, and a crash at 1 a.m. waits until someone notices (PRD §1).

## Vision

> A small, reliable warden that lives on one Linux host, runs each game server in its own container, keeps it in the
> state you asked for, and lets you (and later your friends) run it from a browser or Discord. Supporting a new game
> means writing an adapter, not changing the platform.

GameWarden runs dedicated game servers as containers, from images it builds and maintains itself, one per game. The
images are products in their own right: they learn from existing community images, fit the platform, and are usable by
anyone on their own ([ADR-0005](../decisions/0005-own-game-images.md)).

## Goals

| ID | Goal |
| --- | --- |
| G1 | Install, update, start, stop and restart game servers from a web panel, with no command line. |
| G2 | Keep every server in its desired state: running again after a host reboot, restarted after a crash, within limits. |
| G3 | Add a game by writing a declarative adapter (data, not platform code), with support levels L0–L3. |
| G4 | Make state obvious: live status, live console, job progress, activity feed, Discord notifications. |
| G5 | Never lose a world: scheduled backups, a backup before risky operations, one-click restore. |
| G6 | Friends get roles and per-server scope. `LATER` ([ADR-0003](../decisions/0003-mvp-access-model.md)). |
| G7 | Light: Core idles under 200 MB RAM on a 4 vCPU / 8 GB host. A target `[A]`, measured in P2. |
| G8 | Easy to install and update: one `docker compose up -d`. |

Goals carry no status; their order of delivery is in the [roadmap](../plans/roadmap.md).

## Non-goals

| Non-goal | Reason |
| --- | --- |
| Windows host, Windows service, installer | Linux host with Docker (owner, 2026-12-07; [Q-002](../questions.md#q-002-which-host)). |
| Migrating GameWarden v1 data | Fresh install (owner, 2026-12-07; PRD header). |
| Several hosts or clustering | One host is enough for fewer than ten players per server (PRD §3, v1 docs/01). |
| Managing network reachability (VPN, port forwarding, DNS, TLS termination) | GameWarden binds to the addresses the operator configures; the operator handles the network to players ([Q-001](../questions.md#q-001-how-do-friends-reach-a-linux-host)). |
| The panel on a public address | LAN or VPN only; unsupported in the MVP ([ADR-0003](../decisions/0003-mvp-access-model.md)). |
| Multi-tenant hosting, billing, quotas | For friends only. |
| In-browser file manager | Large attack surface; SSH covers rare manual work. |
| Steam accounts with Steam Guard in SteamCMD | Anonymous logins only; an adapter declares when a game needs a login and falls back to a guide. |

## Personas

Per [ADR-0003](../decisions/0003-mvp-access-model.md).

| Persona | Who | Needs | Tier |
| --- | --- | --- | --- |
| Operator | Runs the host; one person in practice | Install GameWarden, manage servers, adapters, images and the system | `MVP` |
| Admin | Trusted friend | Create servers, change settings, manage mods, restore backups | `LATER` |
| Moderator | Plays often | Restart a stuck server, run `save`, take a backup | `LATER` |
| Player | Any friend | See whether a server is up and how to connect | `LATER` |
