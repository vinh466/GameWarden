// Markdown for the GitHub issues: one issue per packet (header + one comment per event), one pinned board.
import type { AuditFinding, Counts, MilestoneNumbers, PacketView, State, TraceEvent } from './events.ts';

export interface PacketMeta {
  id: string;
  title: string;
  milestone: string;
  size?: string | undefined;
  risk?: string | undefined;
  branch?: string | undefined;
  dependsOn?: string | undefined;
  path?: string | undefined; // repository-relative packet file
}

export interface IssueRef {
  number: number;
  title: string;
  state: string;
}

export interface Live {
  packet: string;
  activity: string; // "edit apps/core/src/app/jobs/install.ts" or "agent running"
  at?: string;
}

const REPO_URL = 'https://github.com/vinh466/GameWarden';

export const STATE_LABEL: Record<State, string> = {
  running: 'state: running',
  verifying: 'state: verifying',
  reviewing: 'state: reviewing',
  fixing: 'state: fixing',
  ready: 'state: ready',
  merged: 'state: merged',
  blocked: 'state: blocked',
};

const STATE_TEXT: Record<State, string> = {
  running: '🔵 running',
  verifying: '🟣 verifying',
  reviewing: '🟠 in review',
  fixing: '🔴 fixing',
  ready: '🟢 ready to merge',
  merged: '✅ merged',
  blocked: '⛔ blocked',
};

export function time(ts: string): string {
  return `${ts.slice(0, 10)} ${ts.slice(11, 16)} UTC`;
}

export function since(ts: string | undefined, now: Date): string {
  if (!ts) return '—';
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(ts)) / 60000));
  return min < 90 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

const counts = (c: Partial<Counts> | undefined): string =>
  `${c?.blocker ?? 0} blocker · ${c?.should ?? 0} should-fix · ${c?.nit ?? 0} nit`;

function workerText(worker?: string, model?: string): string {
  if (!worker) return '—';
  return model ? `${worker} · \`${model}\`` : worker;
}

export function packetTitle(meta: PacketMeta): string {
  return `${meta.id} · ${meta.title}`;
}

export function packetBody(meta: PacketMeta, view: PacketView | undefined, now: Date): string {
  const state = view ? STATE_TEXT[view.state] : '⚪ not started';
  const rows = [
    ['State', state],
    ['Packet', meta.path ? `[${meta.path}](${REPO_URL}/blob/main/${meta.path})` : meta.id],
    ['Milestone', meta.milestone],
    ['Size · risk', `${meta.size ?? '—'} · ${meta.risk ?? '—'}`],
    ['Depends on', meta.dependsOn ?? '—'],
    ['Branch', meta.branch ? `\`${meta.branch}\`` : '—'],
    ['Worker', workerText(view?.worker, view?.model)],
    ['Rounds', view ? String(view.round) : '0'],
    ['Worker time', view && (view.minutes > 0 || view.state !== 'running') ? `${view.minutes} min` : '—'],
    ['Findings', view ? counts(view.findings) : '—'],
    ['Pull request', view?.pr ? `#${view.pr}` : '—'],
  ];
  return [
    `| | |`,
    `| --- | --- |`,
    ...rows.map(([k, v]) => `| **${k}** | ${v} |`),
    '',
    `The trace is below: one comment per step, newest last. The [board](${REPO_URL}/issues?q=label%3Aboard) has every packet.`,
    '',
    `<sub>Updated ${time(now.toISOString())} by the orchestrator.</sub>`,
  ].join('\n');
}

const ICON: Record<string, string> = {
  dispatch: '🚀',
  done: '📦',
  verify: '🧪',
  review: '🔍',
  check: '🧭',
  fix: '🔧',
  pr: '📬',
  merge: '✅',
  blocked: '⛔',
  escape: '🐛',
  slip: '⚠️',
  note: '📝',
};

/** One trace step as an issue comment. */
export function eventComment(e: TraceEvent): string {
  const r = e.round ? `Round ${e.round} · ` : '';
  let head: string;
  let facts: string[] = [];
  switch (e.kind) {
    case 'dispatch':
      head = `${r}dispatched`;
      facts = [workerText(e.worker, e.model)];
      break;
    case 'done':
      head = `${r}worker ${e.result === 'fail' ? 'stopped' : 'done'}${e.minutes !== undefined ? ` in ${e.minutes} min` : ''}`;
      break;
    case 'verify': {
      head = e.result === 'pass' ? 'Verify passed' : 'Verify failed';
      const t = e.tests;
      if (t && !e.title)
        facts = [t.unit && `${t.unit} unit`, t.docker && `${t.docker} Docker`, t.e2e && `${t.e2e} e2e`].filter(Boolean) as string[];
      break;
    }
    case 'review':
      head = `Review: ${e.verdict === 'changes' ? 'changes needed' : e.verdict === 'nits' ? 'approved with nits' : 'approved'}`;
      facts = [e.by ?? 'reviewer', counts(e.counts)];
      break;
    case 'check':
      head = `${e.title ?? 'Check'}: ${e.result === 'fail' ? 'failed' : 'passed'}`;
      if (e.by) facts = [e.by];
      break;
    case 'fix':
      head = 'Orchestrator changed the branch';
      break;
    case 'pr':
      head = `Pull request #${e.pr ?? '?'} opened`;
      break;
    case 'merge':
      head = `Merged #${e.pr ?? '?'}`;
      break;
    case 'blocked':
      head = 'Blocked';
      break;
    case 'escape':
      head = 'Defect found after merge';
      break;
    case 'slip':
      head = 'Orchestrator slip';
      break;
    default:
      head = 'Note';
  }
  const redundant = e.kind === 'check' || (e.kind === 'dispatch' && e.title === e.packet);
  const title = e.title && !redundant ? ` — ${e.title}` : '';
  const meta = [`\`${time(e.ts)}\``, ...facts].join(' · ');
  return [`### ${ICON[e.kind] ?? '•'} ${head}${title}`, meta, e.body ? `\n${e.body.trim()}` : '', `\n<!-- trace:${e.id} -->`]
    .filter((x) => x !== '')
    .join('\n');
}

export interface BoardInput {
  now: Date;
  views: PacketView[];
  issueOf: (packet: string) => number | undefined;
  titleOf: (packet: string) => string;
  live: Live[];
  numbers: MilestoneNumbers[];
  audit: AuditFinding[];
  owner: IssueRef[]; // open owner-action issues
  process: IssueRef[]; // process issues, open first
  slips: TraceEvent[];
}

function packetLink(i: BoardInput, packet: string): string {
  const n = i.issueOf(packet);
  return n ? `#${n} ${packet}` : packet;
}

export function boardBody(i: BoardInput): string {
  const active = i.views.filter((v) => v.state !== 'merged').sort((a, b) => a.id.localeCompare(b.id));
  const merged = i.views
    .filter((v) => v.state === 'merged')
    .sort((a, b) => (b.mergedAt ?? '').localeCompare(a.mergedAt ?? ''))
    .slice(0, 10);
  const liveOf = (p: string): string => i.live.find((l) => l.packet === p)?.activity ?? '';
  const out: string[] = [];
  out.push(`<sub>Updated ${time(i.now.toISOString())} by the orchestrator · one issue per packet holds its full trace · [how this works](${REPO_URL}/blob/main/docs/guides/orchestrating.md#trace-and-board)</sub>`, '');

  out.push('## In flight', '');
  if (active.length === 0) out.push('Nothing running.', '');
  else {
    out.push('| Packet | State | Worker | Round | Round time | Now |', '| --- | --- | --- | --- | --- | --- |');
    for (const v of active)
      out.push(
        `| ${packetLink(i, v.id)} ${i.titleOf(v.id)} | ${STATE_TEXT[v.state]} | ${workerText(v.worker, v.model)} | ${v.round} | ${since(v.since, i.now)} | ${liveOf(v.id) || (v.last.title ?? v.last.kind)} |`,
      );
    out.push('');
  }

  out.push('## Waiting on the owner', '');
  if (i.owner.length === 0) out.push('Nothing.', '');
  else out.push(...i.owner.map((o) => `- [ ] #${o.number} ${o.title}`), '');

  out.push('## Recently merged', '');
  if (merged.length === 0) out.push('None yet in this trace.', '');
  else {
    out.push('| Packet | Rounds | Worker time | Findings (blocker · should-fix · nit) | PR | Merged |', '| --- | --- | --- | --- | --- | --- |');
    for (const v of merged)
      out.push(
        `| ${packetLink(i, v.id)} ${i.titleOf(v.id)} | ${v.round} | ${v.minutes} min | ${v.findings.blocker} · ${v.findings.should} · ${v.findings.nit} | ${v.pr ? `#${v.pr}` : '—'} | ${v.mergedAt ? time(v.mergedAt) : '—'} |`,
      );
    out.push('');
  }

  out.push('## Numbers', '');
  if (i.numbers.length === 0) out.push('No merged packet in this trace yet.');
  else {
    out.push(
      '| Milestone | Merged | First pass | Avg rounds | Worker min / round | Findings (B · S · N) | Found by | Escaped |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const n of i.numbers) {
      const src = Object.entries(n.bySource)
        .sort((a, b) => b[1] - a[1])
        .map(([k, c]) => `${k} ${c}`)
        .join(', ');
      out.push(
        `| ${n.milestone} | ${n.merged} | ${n.firstPass} of ${n.merged} | ${(n.rounds / n.merged).toFixed(1)} | ${n.rounds ? Math.round(n.minutes / n.rounds) : 0} | ${n.findings.blocker} · ${n.findings.should} · ${n.findings.nit} | ${src || '—'} | ${n.escapes} |`,
      );
    }
  }
  out.push('', `Before this trace (M1–M4): the [evaluation table](${REPO_URL}/blob/main/docs/guides/orchestrating.md#evaluating-the-process).`, '');

  out.push('## Audit', '');
  out.push(
    i.audit.length === 0
      ? '✅ Every merged packet in the trace passed verify after its last change and had a review.'
      : i.audit.map((a) => `- ⚠️ ${packetLink(i, a.packet)}: ${a.problem}`).join('\n'),
    '',
  );

  out.push('## Process', '');
  const open = i.process.filter((p) => p.state === 'OPEN');
  const closed = i.process.filter((p) => p.state !== 'OPEN').slice(0, 8);
  if (open.length + closed.length === 0) out.push('No process issue yet.');
  out.push(...open.map((p) => `- [ ] #${p.number} ${p.title}`), ...closed.map((p) => `- [x] #${p.number} ${p.title}`));
  const recent = i.slips.slice(-5).reverse();
  if (recent.length > 0) {
    out.push('', '**Recent orchestrator slips**', '');
    out.push(...recent.map((s) => `- ${time(s.ts)} · ${s.title ?? ''}`));
  }
  return out.join('\n');
}
