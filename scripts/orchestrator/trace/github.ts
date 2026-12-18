// GitHub through the gh CLI (already authenticated as the owner). Every call is synchronous and throws on failure; the
// caller decides whether a failure matters (hooks never fail their script because GitHub is down).
import { execFileSync } from 'node:child_process';

import { STATE_LABEL } from './render.ts';

export const LABELS: Array<[name: string, color: string, description: string]> = [
  ['orchestrator', '5319e7', 'Orchestration trace and board'],
  ['packet', '1d76db', 'One plan packet and its trace'],
  ['board', '0e8a16', 'The orchestrator board'],
  ['owner-action', 'd93f0b', 'Waiting on the owner'],
  ['process', 'fbca04', 'A change to the orchestration process'],
  [STATE_LABEL.running, '1d76db', 'A worker is building or fixing'],
  [STATE_LABEL.verifying, '8a63d2', 'Worker done; verify next'],
  [STATE_LABEL.reviewing, 'e99695', 'Verified; in review'],
  [STATE_LABEL.fixing, 'b60205', 'Review or verify asked for changes'],
  [STATE_LABEL.ready, '0e8a16', 'Approved; merging'],
  [STATE_LABEL.merged, 'c2e0c6', 'Merged'],
  [STATE_LABEL.blocked, '000000', 'Stopped on a blocker'],
];

export interface IssueInfo {
  number: number;
  title: string;
  state: string; // OPEN | CLOSED
  labels: string[];
}

export class GitHub {
  readonly cwd: string;
  constructor(cwd: string) {
    this.cwd = cwd;
  }

  gh(args: string[], input?: string): string {
    return execFileSync('gh', args, {
      cwd: this.cwd,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60_000,
    });
  }

  ensureLabels(): void {
    for (const [name, color, description] of LABELS)
      this.gh(['label', 'create', name, '--color', color, '--description', description, '--force']);
  }

  create(title: string, body: string, labels: string[], assignOwner = false): number {
    const args = ['issue', 'create', '--title', title, '--body-file', '-', '--label', labels.join(',')];
    if (assignOwner) args.push('--assignee', '@me');
    const url = this.gh(args, body).trim();
    const n = Number(/\/issues\/(\d+)/.exec(url)?.[1]);
    if (!Number.isInteger(n)) throw new Error(`unexpected gh output: ${url}`);
    return n;
  }

  view(n: number): IssueInfo {
    const raw = JSON.parse(this.gh(['issue', 'view', String(n), '--json', 'number,title,state,labels'])) as {
      number: number;
      title: string;
      state: string;
      labels: Array<{ name: string }>;
    };
    return { number: raw.number, title: raw.title, state: raw.state, labels: raw.labels.map((l) => l.name) };
  }

  list(label: string, state: 'open' | 'closed' | 'all' = 'all', search?: string): IssueInfo[] {
    const args = ['issue', 'list', '--label', label, '--state', state, '--limit', '200', '--json', 'number,title,state,labels'];
    if (search) args.push('--search', search);
    const raw = JSON.parse(this.gh(args)) as Array<{ number: number; title: string; state: string; labels: Array<{ name: string }> }>;
    return raw.map((r) => ({ number: r.number, title: r.title, state: r.state, labels: r.labels.map((l) => l.name) }));
  }

  comment(n: number, body: string): void {
    this.gh(['issue', 'comment', String(n), '--body-file', '-'], body);
  }

  setBody(n: number, body: string): void {
    this.gh(['issue', 'edit', String(n), '--body-file', '-'], body);
  }

  /** Exactly one "state: …" label. */
  setState(n: number, label: string, current: string[]): void {
    const remove = current.filter((l) => l.startsWith('state: ') && l !== label);
    const args = ['issue', 'edit', String(n)];
    if (!current.includes(label)) args.push('--add-label', label);
    if (remove.length > 0) args.push('--remove-label', remove.join(','));
    if (args.length > 3) this.gh(args);
  }

  close(n: number, comment?: string): void {
    const args = ['issue', 'close', String(n), '--reason', 'completed'];
    if (comment) args.push('--comment', comment);
    this.gh(args);
  }

  reopen(n: number): void {
    this.gh(['issue', 'reopen', String(n)]);
  }

  pin(n: number): void {
    try {
      this.gh(['issue', 'pin', String(n)]);
    } catch {
      // Already pinned, or three issues pinned: not fatal.
    }
  }
}
