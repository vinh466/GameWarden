// Local state of the trace, in the main checkout's .orchestrator/trace/ (git-ignored): the event log, the ids already
// posted to GitHub, and the issue number of each packet.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { KINDS, type Kind, type TraceEvent } from './events.ts';

/** The main checkout (not a worktree), so every worktree shares one trace. */
export function mainRoot(cwd: string = process.cwd()): string {
  const out = execFileSync('git', ['-C', cwd, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
  const first = /^worktree (.+)$/m.exec(out)?.[1];
  if (!first) throw new Error('not inside a git repository');
  return first;
}

export class Store {
  readonly dir: string;
  readonly root: string;
  constructor(root: string) {
    this.root = root;
    this.dir = join(root, '.orchestrator', 'trace');
    mkdirSync(this.dir, { recursive: true });
  }

  private file(name: string): string {
    return join(this.dir, name);
  }

  events(): TraceEvent[] {
    const f = this.file('events.jsonl');
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as TraceEvent)
      .filter((e) => (KINDS as readonly string[]).includes(e.kind as Kind));
  }

  append(e: TraceEvent): void {
    appendFileSync(this.file('events.jsonl'), `${JSON.stringify(e)}\n`);
  }

  synced(): Set<string> {
    const f = this.file('synced.txt');
    return new Set(existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
  }

  markSynced(id: string): void {
    appendFileSync(this.file('synced.txt'), `${id}\n`);
  }

  issues(): Record<string, number> {
    const f = this.file('issues.json');
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, number>) : {};
  }

  setIssue(key: string, n: number): void {
    const all = this.issues();
    all[key] = n;
    writeFileSync(this.file('issues.json'), `${JSON.stringify(all, null, 2)}\n`);
  }
}
