// make-brief.ts: fill scripts/orchestrator/worker-brief.md for one packet (docs/guides/orchestrating.md, step 2).
//
//   node scripts/orchestrator/make-brief.ts <packet-id> [--claude] [--rulings <file>] [--out <file>]
//
// - Finds docs/plans/*/packets/<packet-id>-*.md and takes the branch from its header.
// - --claude adds what a Claude Code worker needs and an opencode worker gets from opencode.json: the absolute
//   worktree path, Node 26 on PATH, the hard rules, and the one-paragraph reply.
// - --rulings appends the orchestrator's rulings for this packet (Markdown list).
// - Writes .orchestrator/briefs/<packet-id>.md unless --out is given. Zero dependencies; Node >= 23.6.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// This checkout (packet files, template) and the main checkout (where .worktrees/ and .orchestrator/ live).
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const mainRoot = /^worktree (.+)$/m.exec(execFileSync('git', ['-C', root, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }))?.[1] ?? root;
const args = process.argv.slice(2);
const id = args[0];
if (!id || !/^[A-Z]\d+-\d+$/.test(id)) {
  console.error('usage: make-brief.ts <packet-id like M2-05> [--claude] [--rulings <file>] [--out <file>]');
  process.exit(2);
}
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const claude = args.includes('--claude');

const plans = join(root, 'docs', 'plans');
let packetFile: string | undefined;
for (const milestone of readdirSync(plans)) {
  const dir = join(plans, milestone, 'packets');
  if (!existsSync(dir)) continue;
  const hit = readdirSync(dir).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
  if (hit) packetFile = `docs/plans/${milestone}/packets/${hit}`;
}
if (!packetFile) {
  console.error(`no packet file for ${id}`);
  process.exit(1);
}
const branch = /\*\*Branch:\*\* `([^`]+)`/.exec(readFileSync(join(root, packetFile), 'utf8'))?.[1];
if (!branch) {
  console.error(`no **Branch:** in ${packetFile}`);
  process.exit(1);
}

const worktree = join(mainRoot, '.worktrees', id);
let extra = '';
if (claude) {
  extra += `Worker setup (Claude Code):

- Your worktree is \`${worktree}\` on branch \`${branch}\` (created by the orchestrator). Run every command there
  (\`cd ${worktree} && …\`) and use absolute paths; never touch the main checkout or another worktree.
- Put Node 26 first in each shell command (\`export PATH=$HOME/.nvm/versions/node/v26.13.1/bin:$PATH\`); pnpm
  12.29.0; run \`pnpm install --frozen-lockfile\` once.
- Hard rules (you are not sandboxed like the opencode workers): no \`git push\`, no \`gh\`, no merge or rebase; Docker
  only on resources you create, named \`gw-test-<random>\` and labelled \`io.github.vinh466.gamewarden.owner=test\`;
  never prune, never \`--remove-orphans\`, never stop or remove anything else.

`;
}
const rulingsFile = flag('--rulings');
if (rulingsFile) extra += `Orchestrator rulings for this packet:\n\n${readFileSync(rulingsFile, 'utf8').trim()}\n`;
if (claude) extra += `\nWhen done, reply with one short paragraph: status, commit hashes, and whether the checks passed.\n`;

let brief = readFileSync(join(root, 'scripts', 'orchestrator', 'worker-brief.md'), 'utf8').split('---\n').slice(1).join('---\n').trimStart();
brief = brief
  .replaceAll('{{PACKET_ID}}', id)
  .replaceAll('{{PACKET_FILE}}', packetFile)
  .replaceAll('{{BRANCH}}', branch)
  .replaceAll('{{EXTRA}}', extra.trim());
if (claude) {
  brief = brief.replace(/^You are an implementing agent[\s\S]*?work only here\./, `You are an implementing agent for the GameWarden repository, working under an orchestrator in the git worktree\n\`${worktree}\` on branch \`${branch}\`; work only there.`);
}
const out = flag('--out') ?? join(mainRoot, '.orchestrator', 'briefs', `${id}.md`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, brief);
console.log(`${out} (${branch}${claude ? ', Claude worker' : ''})`);
