// Check 8: the same calls through dockerode 5.0.1, to compare API shape, types, demuxing and errors.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import Docker from 'dockerode';
import { containerBody, LABELS, LABEL_FILTER, say, sleep } from './common.ts';

const NAME = 'gw-s3-dockerode';
const VOL = 'gw-s3-dockerode-data';
const docker = new Docker({ socketPath: '/var/run/docker.sock', version: 'v1.47' });

// errors: what does a 404 look like?
try {
  await docker.getContainer('gw-s3-does-not-exist').inspect();
} catch (e) {
  const err = e as { statusCode?: number; reason?: string; json?: unknown; message: string };
  say(`404: statusCode=${err.statusCode} reason=${err.reason} json=${JSON.stringify(err.json)} message=${JSON.stringify(err.message)}`);
}
for (const c of await docker.listContainers({ all: true, filters: { name: [NAME], ...LABEL_FILTER } })) {
  await docker.getContainer(c.Id).remove({ force: true, v: true });
}
await docker.createVolume({ Name: VOL, Labels: LABELS });
const body = containerBody({ name: NAME, volume: VOL });
const container = await docker.createContainer({ name: NAME, ...body });

// events, filtered by our label
const ev = (await docker.getEvents({ filters: { ...LABEL_FILTER, type: ['container'] } }));
const actions: string[] = [];
ev.on('data', (b: Buffer) => {
  for (const l of b.toString().split('\n').filter(Boolean)) actions.push((JSON.parse(l) as { Action: string }).Action);
});

await container.start();
// follow the logs: a stream when follow is true; demuxStream splits stdout/stderr frames
const logs = (await container.logs({ follow: true, stdout: true, stderr: true, timestamps: true }));
const out = new PassThrough();
let text = '';
out.on('data', (b: Buffer) => (text += b.toString()));
container.modem.demuxStream(logs, out, out);
while (!text.includes('Game server ready')) await sleep(100);
say('logs follow + modem.demuxStream: ready line seen');

// stdin through attach with hijack
const stdin = (await container.attach({ stream: true, stdin: true, stdout: false, stderr: false, hijack: true }));
stdin.write('save\n');
while (!text.includes('World saved')) await sleep(100);
stdin.end();
say('attach hijack: "save" reached the game');

// logs without follow: a Buffer of raw multiplexed frames, not demuxed
const raw = await container.logs({ follow: false, stdout: true, stderr: true, tail: 2 });
say(`logs follow=false returns ${Buffer.isBuffer(raw) ? 'a Buffer' : typeof raw}; first byte ${raw[0]} (1 = stdout frame header, still multiplexed)`);

const a = performance.now();
const stats = await container.stats({ stream: false, "one-shot": true });
say(`stats one-shot: ${Math.round(performance.now() - a)} ms, memory ${stats.memory_stats.usage}`);

await container.stop({ t: 10 });
const waited = (await container.wait()) as { StatusCode: number };
say(`stop + wait: StatusCode ${waited.StatusCode}`);
assert.equal(waited.StatusCode, 0);
await sleep(300);
(ev as unknown as { destroy(): void }).destroy(); // typed as NodeJS.ReadableStream, which has no destroy()
say(`events seen: ${[...new Set(actions)].join(' | ')}`);
await container.remove({ v: true, force: true });
await docker.getVolume(VOL).remove();
say('dockerode: ok');
process.exit(0);
