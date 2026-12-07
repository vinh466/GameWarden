// Check 2: which console source survives a Core restart without gaps or duplicates (REQ-LC-008)?
// Runs follower.ts as "Core", SIGKILLs it while the game keeps printing, starts it again, and compares what it wrote
// with Docker's own log of the container.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { call, stream, attach, demux, lines, qs, sinceArg } from './engine.ts';
import { say, sleep, createContainer, removeIfExists, inspect, waitFor } from './common.ts';

const NAME = 'gw-s3-console';
const OUT = 'out';
mkdirSync(OUT, { recursive: true });

await removeIfExists(NAME);
const id = await createContainer({ name: NAME, env: { FAKE_TICK: '1', FAKE_SPAM_LINES: '300' } });
await call('POST', `/containers/${id}/start`);
await sleep(2500);

async function send(cmd: string) {
  const s = await attach(id, { stream: true, stdin: true });
  s.end(`${cmd}\n`);
  await new Promise((r) => s.once('close', r));
}

async function truth(): Promise<{ ts: string; text: string }[]> {
  const out: { ts: string; text: string }[] = [];
  const r = await stream(`/containers/${id}/logs${qs({ stdout: true, stderr: true, timestamps: true, tail: 'all' })}`);
  for await (const l of lines(demux(r), true)) out.push({ ts: l.ts!, text: l.text });
  return out;
}

const startCore = (mode: string, file: string): ChildProcess =>
  spawn(process.execPath, ['src/follower.ts', mode, id, file], { stdio: 'inherit' });

async function kill(p: ChildProcess) {
  p.kill('SIGKILL');
  await new Promise((r) => p.once('exit', r));
}

for (const mode of ['logs', 'attach'] as const) {
  const file = `${OUT}/console-${mode}.txt`;
  rmSync(file, { force: true });
  rmSync(`${file}.cursor`, { force: true });
  const before = (await truth()).length;
  let core = startCore(mode, file);
  await sleep(2000);
  await send('spam');
  await sleep(1000);
  await kill(core);
  say(`${mode}: core SIGKILLed; container running = ${(await inspect(id)).State.Running}`);
  await send('spam'); // printed while Core is down
  await sleep(2500);
  core = startCore(mode, file);
  await sleep(1500);
  await send('spam');
  await sleep(2000);
  await kill(core);
  const all = await truth();
  const written = readFileSync(file, 'utf8').trimEnd().split('\n');
  if (mode === 'logs') {
    const expect = all.map((l) => `${l.ts} stdout ${l.text}`);
    const got = new Set(written);
    const dups = written.length - got.size;
    // The follower started with tail=all, so it should hold the whole log up to its last line.
    const last = written.at(-1)!;
    const upTo = expect.slice(0, expect.indexOf(last) + 1);
    const gaps = upTo.filter((l) => !got.has(l));
    say(`logs: Docker has ${all.length} lines, core wrote ${written.length} up to its kill; gaps=${gaps.length} duplicates=${dups} order-equal=${JSON.stringify(upTo) === JSON.stringify(written)}`);
    assert.equal(gaps.length, 0);
    assert.equal(dups, 0);
    const tsCount = new Map<string, number>();
    for (const l of all) tsCount.set(l.ts, (tsCount.get(l.ts) ?? 0) + 1);
    say(`logs: lines sharing a timestamp with another line: ${[...tsCount.values()].filter((n) => n > 1).reduce((a, b) => a + b, 0)} of ${all.length}`);
  } else {
    const since = all.slice(before);
    const got = new Set(written.map((w) => w.replace(/^- \w+ /, '')));
    const missing = since.filter((l) => !got.has(l.text));
    say(`attach: Docker logged ${since.length} lines in this phase, core got ${written.length}; missing=${missing.length} (lines printed while Core was down, never re-sent)`);
  }
}

// Is `since` on logs inclusive, and how precise? Take a line and ask from its exact timestamp, and 1 ns later.
const all = await truth();
const pick = all[Math.floor(all.length / 2)];
for (const [label, since] of [
  ['exact', sinceArg(pick.ts)],
  ['+1ns', sinceArg(pick.ts).replace(/\d$/, (d) => String((Number(d) + 1) % 10))],
  ['+1us', sinceArg(pick.ts).replace(/^(\d+\.\d{6})(\d{3})$/, (_m, a, b) => `${a.slice(0, -1)}${(Number(a.at(-1)) + 1) % 10}${b}`)],
] as const) {
  const r = await stream(`/containers/${id}/logs${qs({ stdout: true, stderr: true, timestamps: true, since })}`);
  let first: string | undefined;
  for await (const l of lines(demux(r), true)) {
    first = l.ts;
    break;
  }
  r.destroy();
  say(`logs since=${label} (${since}) of line ts ${pick.ts}: first line returned ts ${first} -> ${first === pick.ts ? 'included' : 'excluded'}`);
}

// Does the log survive a container restart, and does the follow stream end on stop?
const f = await stream(`/containers/${id}/logs${qs({ follow: true, stdout: true, timestamps: true, since: Math.floor(Date.now() / 1000) })}`);
const ended = new Promise<number>((r) => f.on('end', () => r(Date.now())).on('close', () => r(Date.now())));
f.resume();
const stopAt = Date.now();
await call('POST', `/containers/${id}/stop${qs({ t: 10 })}`);
say(`logs follow stream ended ${(await ended) - stopAt} ms after the stop call`);
const countStopped = (await truth()).length;
await call('POST', `/containers/${id}/start`);
await sleep(2000);
const afterRestart = await truth();
say(`log lines before the container restart: ${countStopped}; after it: ${afterRestart.length} (older run kept = ${afterRestart.length > countStopped})`);

await removeIfExists(NAME);
say('core-restart: ok');
process.exit(0);
