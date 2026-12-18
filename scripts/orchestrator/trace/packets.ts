// Packet metadata read from the plan files (docs/plans/<milestone>/packets/<ID>-<slug>.md).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { milestoneOf } from './events.ts';
import type { PacketMeta } from './render.ts';

export function packetMeta(root: string, id: string): PacketMeta {
  const plans = join(root, 'docs', 'plans');
  const base: PacketMeta = { id, title: id, milestone: milestoneOf(id) };
  if (!existsSync(plans)) return base;
  for (const dir of readdirSync(plans)) {
    const packets = join(plans, dir, 'packets');
    if (!existsSync(packets)) continue;
    const file = readdirSync(packets).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
    if (!file) continue;
    const text = readFileSync(join(packets, file), 'utf8');
    const title = /^# [^:]+:\s*(.+)$/m.exec(text)?.[1]?.trim();
    const line = /\*\*Milestone:\*\*.*$/m.exec(text)?.[0] ?? '';
    // The header can wrap onto the next line; join the bullet before reading fields.
    const header = text.slice(text.indexOf(line), text.indexOf(line) + 400).replace(/\n\s+/g, ' ');
    const field = (name: string): string | undefined =>
      new RegExp(`\\*\\*${name}:\\*\\*\\s*([^·\\n]+)`).exec(header)?.[1]?.trim();
    return {
      id,
      title: title ?? id,
      milestone: milestoneOf(id),
      size: field('Size'),
      risk: field('Risk'),
      dependsOn: field('Depends on'),
      branch: /\*\*Branch:\*\* `([^`]+)`/.exec(text)?.[1],
      path: `docs/plans/${dir}/packets/${file}`,
    };
  }
  return base;
}
