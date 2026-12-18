// What a running worker is doing right now. opencode: its session export (last tool call) and whether the process is
// alive. Claude Code workers run inside the orchestrator's session and have no outside view.
import { execFileSync } from 'node:child_process';
import { relative } from 'node:path';

import type { PacketView } from './events.ts';
import type { Live } from './render.ts';

export function sessionOf(packet: string): string {
  return `ses_gw_${packet.toLowerCase().replace(/-/g, '_')}`;
}

function alive(session: string): boolean {
  try {
    execFileSync('pgrep', ['-f', `opencode run .*--session ${session}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

interface ExportTool {
  type: string;
  name?: string;
  state?: { status?: string; input?: Record<string, unknown> };
}
interface ExportMessage {
  type?: string;
  time?: { created?: number; completed?: number };
  content?: ExportTool[];
}

/** "edit apps/core/src/app/jobs/install.ts" from the last tool call in the export. */
export function lastActivity(exported: { messages?: ExportMessage[] }, worktree: string): { text: string; at?: number | undefined } | undefined {
  const messages = exported.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const tools = (m?.content ?? []).filter((c) => c.type === 'tool');
    const t = tools.at(-1);
    if (!t) continue;
    const input = t.state?.input ?? {};
    const target =
      (typeof input.path === 'string' && relative(worktree, input.path)) ||
      (typeof input.filePath === 'string' && relative(worktree, input.filePath)) ||
      (typeof input.command === 'string' && input.command.split('\n')[0]?.slice(0, 60)) ||
      (typeof input.pattern === 'string' && input.pattern.slice(0, 40)) ||
      '';
    return { text: `${t.name ?? 'tool'} ${target}`.trim(), at: m?.time?.completed ?? m?.time?.created };
  }
  return undefined;
}

export function liveOf(views: PacketView[], root: string, now: Date): Live[] {
  const out: Live[] = [];
  for (const v of views) {
    if (v.state !== 'running') continue;
    if (v.worker !== 'opencode') {
      out.push({ packet: v.id, activity: `${v.worker ?? 'worker'} agent running (no outside view)` });
      continue;
    }
    const session = sessionOf(v.id);
    if (!alive(session)) {
      out.push({ packet: v.id, activity: '⚠️ worker process not running; round not recorded as done' });
      continue;
    }
    try {
      const raw = execFileSync('opencode', ['session', 'export', session], {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 256 * 1024 * 1024,
      });
      const act = lastActivity(JSON.parse(raw) as { messages?: ExportMessage[] }, `${root}/.worktrees/${v.id}`);
      const ago = act?.at ? ` (${Math.max(0, Math.round((now.getTime() - act.at) / 60000))} min ago)` : '';
      out.push({ packet: v.id, activity: act ? `\`${act.text.replace(/`/g, "'")}\`${ago}` : 'starting' });
    } catch {
      out.push({ packet: v.id, activity: 'running (session not readable)' });
    }
  }
  return out;
}
