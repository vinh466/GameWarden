// trace.ts: record orchestration events and mirror them to GitHub (one issue per packet, one pinned board).
// See docs/guides/orchestrating.md#trace-and-board.
//
//   node scripts/orchestrator/trace/trace.ts init                       labels + board issue
//   node scripts/orchestrator/trace/trace.ts event <packet> <kind> [flags]  record one step, then sync
//   node scripts/orchestrator/trace/trace.ts sync                       post unposted events, refresh issues + board
//   node scripts/orchestrator/trace/trace.ts board                      refresh the board (live worker activity)
//   node scripts/orchestrator/trace/trace.ts status                     print the board locally, no GitHub writes
//   node scripts/orchestrator/trace/trace.ts owner "<title>" [--body-file f]    open an owner-action issue
//   node scripts/orchestrator/trace/trace.ts process "<title>" [--body-file f]  open a process issue
//   node scripts/orchestrator/trace/trace.ts close <issue> [--comment "…"]
//
// Event flags: --title, --body-file (- for stdin), --round, --worker, --model, --minutes, --result pass|fail,
// --verdict approve|nits|changes, --by, --counts <blocker>,<should>,<nit>, --pr, --tests unit=N,docker=N,e2e=N,
// --at <ISO time> (backfill), --no-sync. <packet> is a packet id (M5-06) or "orchestrator" (slips and notes).
// Recording never fails because GitHub is unreachable: the event stays local and the next sync posts it.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

import {
  KINDS,
  audit,
  derive,
  isPacket,
  newId,
  numbers,
  scrub,
  type Kind,
  type PacketView,
  type TraceEvent,
  type Verdict,
} from './events.ts';
import { GitHub, type IssueInfo } from './github.ts';
import { liveOf } from './live.ts';
import { packetMeta } from './packets.ts';
import { STATE_LABEL, boardBody, eventComment, packetBody, packetTitle, type IssueRef } from './render.ts';
import { Store, mainRoot } from './store.ts';

const root = mainRoot();
const store = new Store(root);
const gh = new GitHub(root);
const clean = (s: string): string => scrub(s, homedir(), root);

function flags(argv: string[]): { pos: string[]; f: Map<string, string> } {
  const pos: string[] = [];
  const f = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) f.set(a.slice(2), 'true');
      else {
        f.set(a.slice(2), next);
        i++;
      }
    } else pos.push(a);
  }
  return { pos, f };
}

function readBody(spec: string | undefined): string | undefined {
  if (!spec) return undefined;
  return readFileSync(spec === '-' ? 0 : spec, 'utf8');
}

function num(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`not a number: ${v}`);
  return n;
}

function buildEvent(packet: string, kind: Kind, f: Map<string, string>): TraceEvent {
  const at = f.get('at');
  const now = at ? new Date(at) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`bad --at: ${at}`);
  const e: TraceEvent = { id: newId(new Date(), store.events().length), ts: now.toISOString(), packet, kind };
  const title = f.get('title');
  if (title) e.title = title;
  const body = readBody(f.get('body-file'));
  if (body) e.body = body;
  const round = num(f.get('round'));
  if (round !== undefined) e.round = round;
  else if (kind === 'dispatch') e.round = (derive(store.events()).get(packet)?.round ?? 0) + 1;
  else if (kind === 'done') e.round = derive(store.events()).get(packet)?.round;
  for (const k of ['worker', 'model', 'by'] as const) {
    const v = f.get(k);
    if (v) e[k] = v;
  }
  const minutes = num(f.get('minutes'));
  if (minutes !== undefined) e.minutes = minutes;
  const result = f.get('result');
  if (result === 'pass' || result === 'fail') e.result = result;
  const verdict = f.get('verdict');
  if (verdict) e.verdict = verdict as Verdict;
  const c = f.get('counts');
  if (c) {
    const [blocker, should, nit] = c.split(',').map((x) => Number(x) || 0);
    e.counts = { blocker: blocker ?? 0, should: should ?? 0, nit: nit ?? 0 };
  }
  const pr = num(f.get('pr'));
  if (pr !== undefined) e.pr = pr;
  const tests = f.get('tests');
  if (tests) {
    e.tests = {};
    for (const part of tests.split(',')) {
      const [k, v] = part.split('=');
      if ((k === 'unit' || k === 'docker' || k === 'e2e') && v) e.tests[k] = Number(v);
    }
  }
  return e;
}

function packetIssue(packet: string): number {
  const cached = store.issues()[packet];
  if (cached) return cached;
  const found = gh.list('packet', 'all', `${packet} in:title`).find((i) => i.title.startsWith(`${packet} ·`));
  if (found) {
    store.setIssue(packet, found.number);
    return found.number;
  }
  const meta = packetMeta(root, packet);
  const n = gh.create(packetTitle(meta), clean(packetBody(meta, undefined, new Date())), ['orchestrator', 'packet']);
  store.setIssue(packet, n);
  return n;
}

function refreshPacket(packet: string, view: PacketView | undefined): void {
  const n = packetIssue(packet);
  const meta = packetMeta(root, packet);
  gh.setBody(n, clean(packetBody(meta, view, new Date())));
  if (!view) return;
  const info = gh.view(n);
  gh.setState(n, STATE_LABEL[view.state], info.labels);
  if (view.state === 'merged' && info.state === 'OPEN') gh.close(n);
  if (view.state !== 'merged' && info.state !== 'OPEN') gh.reopen(n);
}

function boardIssue(): number {
  const cached = store.issues().__board;
  if (cached) return cached;
  const found = gh.list('board', 'open')[0];
  const n = found?.number ?? gh.create('Orchestrator board', 'Starting…', ['orchestrator', 'board']);
  if (!found) gh.pin(n);
  store.setIssue('__board', n);
  return n;
}

function boardText(withGitHub: boolean): string {
  const events = store.events();
  const views = [...derive(events).values()];
  const issues = store.issues();
  const ref = (i: IssueInfo): IssueRef => ({ number: i.number, title: i.title, state: i.state });
  const owner = withGitHub ? gh.list('owner-action', 'open').map(ref).sort((a, b) => a.number - b.number) : [];
  const process = withGitHub
    ? gh
        .list('process', 'all')
        .map(ref)
        .sort((a, b) => (a.state === b.state ? (a.state === 'OPEN' ? a.number - b.number : b.number - a.number) : a.state === 'OPEN' ? -1 : 1))
    : [];
  return clean(
    boardBody({
      now: new Date(),
      views,
      issueOf: (p) => issues[p],
      titleOf: (p) => packetMeta(root, p).title,
      live: liveOf(views, root, new Date()),
      numbers: numbers(events),
      audit: audit(events),
      owner,
      process,
      slips: events.filter((e) => e.kind === 'slip'),
    }),
  );
}

function refreshBoard(): void {
  gh.setBody(boardIssue(), boardText(true));
}

function sync(): void {
  const synced = store.synced();
  const events = store.events();
  const touched = new Set<string>();
  for (const e of [...events].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (synced.has(e.id)) continue;
    if (isPacket(e.packet)) {
      gh.comment(packetIssue(e.packet), clean(eventComment(e)));
      touched.add(e.packet);
    }
    store.markSynced(e.id);
  }
  const views = derive(events);
  for (const p of touched) refreshPacket(p, views.get(p));
  refreshBoard();
}

function trySync(what: () => void): void {
  try {
    what();
  } catch (error) {
    const msg = error instanceof Error ? error.message.split('\n')[0] : String(error);
    console.error(`trace: GitHub not updated (${msg}); the event is kept and the next sync posts it`);
  }
}

function main(): void {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, f } = flags(rest);
  switch (cmd) {
    case 'init':
      gh.ensureLabels();
      console.log(`board: #${boardIssue()}`);
      refreshBoard();
      return;
    case 'event': {
      const [packet, kind] = pos;
      if (!packet || !kind || !(KINDS as readonly string[]).includes(kind))
        throw new Error(`usage: event <packet> <${KINDS.join('|')}> [flags]`);
      const e = buildEvent(packet, kind as Kind, f);
      store.append(e);
      console.log(`trace: ${e.packet} ${e.kind}${e.round ? ` round ${e.round}` : ''}`);
      if (f.get('no-sync') !== 'true') trySync(sync);
      return;
    }
    case 'sync':
      sync();
      return;
    case 'board':
      trySync(refreshBoard);
      return;
    case 'status':
      console.log(boardText(f.get('github') === 'true'));
      return;
    case 'owner':
    case 'process': {
      const title = pos[0];
      if (!title) throw new Error(`usage: ${cmd} "<title>" [--body-file f]`);
      const body = clean(readBody(f.get('body-file')) ?? '');
      const n = gh.create(title, body, ['orchestrator', cmd === 'owner' ? 'owner-action' : 'process'], cmd === 'owner');
      console.log(`#${n}`);
      trySync(refreshBoard);
      return;
    }
    case 'close': {
      const n = Number(pos[0]);
      if (!Number.isInteger(n)) throw new Error('usage: close <issue> [--comment "…"]');
      gh.close(n, f.get('comment') ? clean(f.get('comment') ?? '') : undefined);
      trySync(refreshBoard);
      return;
    }
    default:
      throw new Error('usage: trace.ts init|event|sync|board|status|owner|process|close (see the header)');
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
