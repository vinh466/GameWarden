// The orchestration trace: an append-only event log and what is derived from it (packet states, numbers, audit).
// Pure functions only; reading and writing files lives in store.ts, GitHub in github.ts.

export const KINDS = [
  'dispatch', // a worker round starts (round 1 = first build, later rounds = fixes)
  'done', // the worker finished its round (minutes, its own summary)
  'verify', // verify.sh result
  'review', // a review: by whom, verdict, findings
  'check', // another check by the orchestrator: browser walk, smoke, e2e, guard-off
  'fix', // the orchestrator changed the branch itself (merge conflict, small fix)
  'pr', // pull request opened
  'merge', // merged
  'blocked', // stopped on a blocker
  'escape', // a defect of this packet found after it merged
  'slip', // an orchestrator mistake (process, not product)
  'note', // anything else worth keeping in the trace
] as const;
export type Kind = (typeof KINDS)[number];

export type Verdict = 'approve' | 'nits' | 'changes';
export type State = 'running' | 'verifying' | 'reviewing' | 'fixing' | 'ready' | 'merged' | 'blocked';

export interface Counts {
  blocker: number;
  should: number;
  nit: number;
}

export interface TraceEvent {
  id: string;
  ts: string; // ISO 8601, UTC
  packet: string; // a packet id (M5-06) or "orchestrator"
  kind: Kind;
  title?: string; // one line, shown in the board and as the comment heading's detail
  body?: string; // markdown details for the packet issue
  round?: number | undefined;
  worker?: string; // opencode | claude | orchestrator
  model?: string;
  minutes?: number;
  result?: 'pass' | 'fail';
  verdict?: Verdict;
  by?: string; // who reviewed or checked
  counts?: Partial<Counts>;
  pr?: number;
  tests?: { unit?: number; docker?: number; e2e?: number };
}

export interface PacketView {
  id: string;
  state: State;
  round: number;
  worker?: string;
  model?: string;
  since?: string; // start of the current round
  last: TraceEvent;
  minutes: number; // worker minutes, all rounds
  findings: Counts;
  reviews: number;
  pr?: number;
  mergedAt?: string;
  escapes: number;
}

export const zero = (): Counts => ({ blocker: 0, should: 0, nit: 0 });

export function newId(now: Date, seq = 0): string {
  return `${now.toISOString().replace(/[-:.TZ]/g, '')}-${seq}`;
}

/** The milestone of a packet id: "M5-06" → "M5"; anything else → "other". */
export function milestoneOf(packet: string): string {
  return /^(M\d+)-/.exec(packet)?.[1] ?? 'other';
}

export function isPacket(packet: string): boolean {
  return /^M\d+-\d+$/.test(packet);
}

/** Folds the events of each packet, in time order, into its current view. */
export function derive(events: readonly TraceEvent[]): Map<string, PacketView> {
  const views = new Map<string, PacketView>();
  const sorted = [...events].sort((a, b) => a.ts.localeCompare(b.ts));
  for (const e of sorted) {
    if (!isPacket(e.packet)) continue;
    let v = views.get(e.packet);
    if (!v) {
      v = { id: e.packet, state: 'running', round: 0, last: e, minutes: 0, findings: zero(), reviews: 0, escapes: 0 };
      views.set(e.packet, v);
    }
    v.last = e;
    switch (e.kind) {
      case 'dispatch':
        v.round = e.round ?? v.round + 1;
        v.state = 'running';
        v.since = e.ts;
        if (e.worker) v.worker = e.worker;
        if (e.model) v.model = e.model;
        break;
      case 'done':
        v.minutes += e.minutes ?? 0;
        v.state = e.result === 'fail' ? 'fixing' : 'verifying';
        break;
      case 'verify':
        v.state = e.result === 'pass' ? 'reviewing' : 'fixing';
        break;
      case 'review':
        v.reviews += 1;
        v.findings.blocker += e.counts?.blocker ?? 0;
        v.findings.should += e.counts?.should ?? 0;
        v.findings.nit += e.counts?.nit ?? 0;
        v.state = e.verdict === 'changes' ? 'fixing' : 'ready';
        break;
      case 'check':
        if (e.result === 'fail') v.state = 'fixing';
        break;
      case 'fix':
        v.state = 'verifying';
        break;
      case 'pr':
        if (e.pr) v.pr = e.pr;
        if (v.state !== 'merged') v.state = 'ready';
        break;
      case 'merge':
        if (e.pr) v.pr = e.pr;
        v.state = 'merged';
        v.mergedAt = e.ts;
        break;
      case 'blocked':
        v.state = 'blocked';
        break;
      case 'escape':
        v.escapes += 1;
        break;
      default:
        break;
    }
  }
  return views;
}

export interface MilestoneNumbers {
  milestone: string;
  merged: number;
  firstPass: number; // merged after one worker round
  rounds: number; // worker rounds of merged packets
  minutes: number; // worker minutes of merged packets
  findings: Counts;
  bySource: Record<string, number>; // findings (blocker + should) by who found them
  escapes: number;
}

/** Numbers per milestone over merged packets; slips are counted separately (they belong to the orchestrator). */
export function numbers(events: readonly TraceEvent[]): MilestoneNumbers[] {
  const views = derive(events);
  const out = new Map<string, MilestoneNumbers>();
  for (const v of views.values()) {
    if (v.state !== 'merged') continue;
    const m = milestoneOf(v.id);
    const n = out.get(m) ?? {
      milestone: m,
      merged: 0,
      firstPass: 0,
      rounds: 0,
      minutes: 0,
      findings: zero(),
      bySource: {},
      escapes: 0,
    };
    n.merged += 1;
    if (v.round <= 1) n.firstPass += 1;
    n.rounds += Math.max(1, v.round);
    n.minutes += v.minutes;
    n.findings.blocker += v.findings.blocker;
    n.findings.should += v.findings.should;
    n.findings.nit += v.findings.nit;
    n.escapes += v.escapes;
    out.set(m, n);
  }
  for (const e of events) {
    if ((e.kind !== 'review' && e.kind !== 'check') || !isPacket(e.packet)) continue;
    const n = out.get(milestoneOf(e.packet));
    if (!n || views.get(e.packet)?.state !== 'merged') continue;
    const found = (e.counts?.blocker ?? 0) + (e.counts?.should ?? 0);
    if (found === 0) continue;
    const source = e.by ?? e.kind;
    n.bySource[source] = (n.bySource[source] ?? 0) + found;
  }
  return [...out.values()].sort((a, b) => a.milestone.localeCompare(b.milestone, 'en', { numeric: true }));
}

export interface AuditFinding {
  packet: string;
  problem: string;
}

/**
 * Invariants of the loop, checked on every merged packet: a passing verify after the last worker round and before the
 * merge, and at least one review before the merge. A violation means the trace is incomplete or a step was skipped.
 */
export function audit(events: readonly TraceEvent[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const byPacket = new Map<string, TraceEvent[]>();
  for (const e of [...events].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (!isPacket(e.packet)) continue;
    byPacket.set(e.packet, [...(byPacket.get(e.packet) ?? []), e]);
  }
  for (const [packet, list] of byPacket) {
    const mergeAt = list.findIndex((e) => e.kind === 'merge');
    if (mergeAt < 0) continue;
    const before = list.slice(0, mergeAt);
    const lastWork = Math.max(
      before.map((e) => e.kind).lastIndexOf('dispatch'),
      before.map((e) => e.kind).lastIndexOf('fix'),
    );
    const verified = before.slice(lastWork + 1).some((e) => e.kind === 'verify' && e.result === 'pass');
    if (!verified) findings.push({ packet, problem: 'merged without a passing verify after the last change' });
    if (!before.some((e) => e.kind === 'review')) findings.push({ packet, problem: 'merged without a review' });
  }
  return findings;
}

/** Strips local paths and anything that looks like a secret before text leaves the machine (the repo is public). */
export function scrub(text: string, home: string, repoRoot: string): string {
  let out = text;
  if (repoRoot) out = out.split(`${repoRoot}/`).join('').split(repoRoot).join('.');
  if (home) out = out.split(home).join('~');
  out = out.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9-]{20,}|gw_[A-Za-z0-9]{24,})\b/g, '[redacted]');
  out = out.replace(/(password|token|secret)(\s*[=:]\s*)(\S{6,})/gi, '$1$2[redacted]');
  return out;
}
