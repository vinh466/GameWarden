// Checks 1, 3, 4, 5 and 6 of spike S3 with the thin client: create, start, readiness, stdin through an attach hijack,
// stop/restart/kill/remove, events, health, crash, hang, OOM, restart policies, stats.
// Prints one line per observation; exits 1 on a failed assertion.
import assert from 'node:assert/strict';
import { call, stream, attach, demux, lines, ndjson, parseEvent, nanoToSince, qs, sinceArg, type DockerEvent } from './engine.ts';
import {
  LABEL_FILTER,
  say,
  sleep,
  createContainer,
  createVolume,
  removeIfExists,
  removeVolumeIfExists,
  inspect,
  waitFor,
} from './common.ts';

const GAME = 'gw-s3-game';
const AUTO = 'gw-s3-auto';
const ANON = 'gw-s3-anon';
const OOM = 'gw-s3-oom';
const VOL = 'gw-s3-data';

// --- clean slate (only our own names) ---
for (const n of [GAME, AUTO, ANON, OOM]) await removeIfExists(n);
await removeVolumeIfExists(VOL);

// --- events: one stream for the whole run, filtered by our label ---
const events: DockerEvent[] = [];
const evAbort = new AbortController();
const runStart = (Date.now() / 1000).toFixed(3);
const evRes = await stream(
  `/events${qs({ since: runStart, filters: { ...LABEL_FILTER, type: ['container'] } })}`,
  evAbort.signal,
);
(async () => {
  try {
    for await (const e of ndjson(evRes, parseEvent)) {
      events.push(e);
      const a = e.Actor.Attributes;
      const extra = a.exitCode !== undefined ? ` exitCode=${a.exitCode}` : '';
      say(`event ${a.name} ${e.Action}${extra}`);
    }
  } catch {}
})();
const waitEvent = (name: string, action: string, from = 0) =>
  waitFor(`event ${name} ${action}`, async () => events.slice(from).find((e) => e.Actor.Attributes.name === name && e.Action === action), 60_000);

// --- check 1: create with the full spec ---
await createVolume(VOL);
const id = await createContainer({ name: GAME, volume: VOL });
let info = await inspect(id);
say(`created ${GAME} ${id.slice(0, 12)}: status=${info.State.Status}`);
assert.equal(info.Config.StopTimeout, 10);
assert.equal(info.Config.OpenStdin, true);
assert.equal(info.Config.StdinOnce, false);
assert.equal(info.Config.Tty, false);
assert.equal(info.HostConfig.Memory, 256 * 1024 * 1024);
assert.equal(info.HostConfig.NanoCpus, 500_000_000);
assert.deepEqual(info.HostConfig.RestartPolicy, { Name: 'no', MaximumRetryCount: 0 });
assert.equal(info.Config.Labels['io.gamewarden.spike'], 's3');

// readiness: follow the logs from before start, so the ready line cannot be missed
const startAt = Date.now();
await call('POST', `/containers/${id}/start`);
const logAbort = new AbortController();
const logRes = await stream(
  `/containers/${id}/logs${qs({ follow: true, stdout: true, stderr: true, timestamps: true, tail: 'all' })}`,
  logAbort.signal,
);
const seen: string[] = [];
const ready = (async () => {
  try {
    for await (const l of lines(demux(logRes), true)) {
      seen.push(l.text);
      if (l.text.includes('Game server ready')) return Date.now() - startAt;
    }
  } catch {}
  return -1;
})();
const readyMs = await ready;
say(`ready line after ${readyMs} ms (FAKE_READY_DELAY=1)`);
info = await inspect(id);
say(`ports: ${JSON.stringify(info.NetworkSettings.Ports)}`);
assert.equal(info.NetworkSettings.Ports['2456/udp']?.[0]?.HostIp, '127.0.0.1');
say(`health right after ready: ${info.State.Health?.Status}`);
const healthyMs = await waitFor('healthy', async () => ((await inspect(id)).State.Health?.Status === 'healthy' ? Date.now() - startAt : undefined), 40_000);
say(`healthy after ${healthyMs} ms from start (HEALTHCHECK interval 10s)`);

// tail the console in the background for the rest of the run
const tail: string[] = [];
const tailAbort = new AbortController();
const follow = async (since: string) => {
  const r = await stream(
    `/containers/${id}/logs${qs({ follow: true, stdout: true, stderr: true, timestamps: true, since })}`,
    tailAbort.signal,
  );
  try {
    for await (const l of lines(demux(r), true)) tail.push(l.text);
  } catch {}
};
logAbort.abort();
void follow(String(Math.floor(startAt / 1000)));
const waitLine = (re: RegExp, from = 0) =>
  waitFor(`log ${re}`, async () => (tail.slice(from).some((t) => re.test(t)) ? true : undefined), 15_000);

// --- check 3: stdin through an attach hijack, stdin only ---
let mark = tail.length;
let sock = await attach(id, { stream: true, stdin: true, stdout: false, stderr: false });
sock.write('save\n');
await waitLine(/World saved .*world\.world/, mark);
say('stdin attach: "save" reached the game (World saved)');
// detach cleanly: end our half; the container's stdin stays open because StdinOnce=false
sock.end();
await new Promise((r) => sock.once('close', r));
await sleep(1500);
info = await inspect(id);
assert.equal(info.State.Running, true);
say(`after detaching (socket.end) the container is still ${info.State.Status}`);
mark = tail.length;
sock = await attach(id, { stream: true, stdin: true, stdout: false, stderr: false });
sock.write('nonsense\n');
await waitLine(/Unknown command: nonsense/, mark);
say('re-attached stdin still works (stdin was not closed by the first detach)');
sock.destroy();
await sleep(500);
assert.equal((await inspect(id)).State.Running, true);
say('after destroying the attach socket abruptly the container is still running');

// --- check 6: stats cost ---
for (const q of [{ stream: false }, { stream: false, 'one-shot': true }]) {
  const times: number[] = [];
  let s: { memory_stats: { usage: number; limit: number }; cpu_stats: { cpu_usage: { total_usage: number }; online_cpus: number; system_cpu_usage?: number }; precpu_stats: { cpu_usage: { total_usage: number }; system_cpu_usage?: number } } | undefined;
  for (let i = 0; i < 3; i++) {
    const a = performance.now();
    s = await call('GET', `/containers/${id}/stats${qs(q)}`);
    times.push(Math.round(performance.now() - a));
  }
  say(`stats ${JSON.stringify(q)}: ${times.join(', ')} ms; mem usage=${s!.memory_stats.usage} limit=${s!.memory_stats.limit}; precpu total=${s!.precpu_stats.cpu_usage.total_usage} system=${s!.precpu_stats.system_cpu_usage} online_cpus=${s!.cpu_stats.online_cpus}`);
}

// --- check 1: stop with a timeout saves the world ---
mark = tail.length;
let evMark = events.length;
let a = Date.now();
await call('POST', `/containers/${id}/stop${qs({ t: 10 })}`);
say(`stop t=10 returned after ${Date.now() - a} ms`);
const waited = await call<{ StatusCode: number }>('POST', `/containers/${id}/wait${qs({ condition: 'not-running' })}`);
info = await inspect(id);
say(`after stop: status=${info.State.Status} exit=${info.State.ExitCode} wait.StatusCode=${waited.StatusCode}`);
assert.equal(info.State.ExitCode, 0);
await sleep(300);
assert.ok(seenOrTail(/Saving world .*SIGTERM/), 'world saved on SIGTERM');
say('the world was saved on SIGTERM before exit');
const dieStop = await waitEvent(GAME, 'die', evMark);
say(`die event attributes: exitCode=${dieStop.Actor.Attributes.exitCode} (keys: ${Object.keys(dieStop.Actor.Attributes).join(',')})`);

function seenOrTail(re: RegExp) {
  return tail.some((t) => re.test(t));
}

// restart: start again, then POST /restart
mark = tail.length;
await call('POST', `/containers/${id}/start`);
void follow(sinceArg(new Date().toISOString()));
await waitLine(/Loading existing world/, mark);
say('second start loads the existing world from the named volume');
evMark = events.length;
a = Date.now();
await call('POST', `/containers/${id}/restart${qs({ t: 10 })}`);
say(`restart t=10 returned after ${Date.now() - a} ms`);
await waitEvent(GAME, 'restart', evMark);
say(`events of a restart: ${events.slice(evMark).filter((e) => e.Actor.Attributes.name === GAME).map((e) => e.Action).join(', ')}`);
// a follow stream ends when the container stops; re-open after the restart
void follow(sinceArg(new Date().toISOString()));

// --- check 5: crash -> die exit 1 ---
await waitFor('running', async () => ((await inspect(id)).State.Running ? true : undefined), 10_000);
await sleep(1500);
evMark = events.length;
sock = await attach(id, { stream: true, stdin: true });
sock.write('crash\n');
const dieCrash = await waitEvent(GAME, 'die', evMark);
sock.destroy();
say(`crash: die exitCode=${dieCrash.Actor.Attributes.exitCode}, status=${(await inspect(id)).State.Status}`);
assert.equal(dieCrash.Actor.Attributes.exitCode, '1');

// --- check 5: hang -> unhealthy; stop then needs SIGKILL ---
evMark = events.length;
await call('POST', `/containers/${id}/start`);
await waitFor('healthy', async () => ((await inspect(id)).State.Health?.Status === 'healthy' ? true : undefined), 40_000);
sock = await attach(id, { stream: true, stdin: true });
const hangAt = Date.now();
sock.write('hang\n');
sock.end();
const unhealthy = await waitEvent(GAME, 'health_status: unhealthy', evMark);
info = await inspect(id);
say(`hang: unhealthy after ${Date.now() - hangAt} ms; FailingStreak=${info.State.Health?.FailingStreak}; event action="${unhealthy.Action}"`);
a = Date.now();
await call('POST', `/containers/${id}/stop${qs({ t: 3 })}`);
info = await inspect(id);
say(`stop t=3 of a hung server: ${Date.now() - a} ms, exit=${info.State.ExitCode}`);
assert.equal(info.State.ExitCode, 137);

// kill
await call('POST', `/containers/${id}/start`);
await sleep(1500);
evMark = events.length;
await call('POST', `/containers/${id}/kill${qs({ signal: 'SIGKILL' })}`);
const dieKill = await waitEvent(GAME, 'die', evMark);
say(`kill SIGKILL: events ${events.slice(evMark).map((e) => e.Action).join(', ')}; exitCode=${dieKill.Actor.Attributes.exitCode}`);

// --- check 4: replay events with since/until after a "disconnect" ---
const replayAbort = new AbortController();
const until = (Date.now() / 1000).toFixed(3);
const replay: DockerEvent[] = [];
for await (const e of ndjson(
  await stream(`/events${qs({ since: runStart, until, filters: { ...LABEL_FILTER, type: ['container'] } })}`, replayAbort.signal),
  parseEvent,
))
  replay.push(e);
const liveUpTo = events.filter((e) => BigInt(e.nano) <= BigInt(until.replace('.', '')) * 1_000_000n);
const replayed = new Set(replay.map((e) => e.nano));
const missing = liveUpTo.filter((e) => !replayed.has(e.nano));
say(`events replayed with since=${runStart}&until=${until}: ${replay.length}; seen live up to then: ${liveUpTo.length}; missing from the replay: ${missing.length} (${missing.map((e) => `${e.Actor.Attributes.name} ${e.Action}`).join(', ')})`);
say(`  oldest replayed event: ${replay[0] ? nanoToSince(replay[0].nano) : 'none'}; every replayed event was seen live = ${replay.every((e) => liveUpTo.some((l) => l.nano === e.nano))}`);
// how far back does the daemon remember, for every container on the host (unfiltered)?
const all: DockerEvent[] = [];
for await (const e of ndjson(await stream(`/events${qs({ since: Math.floor(Date.now() / 1000) - 3600, until })}`), parseEvent)) all.push(e);
say(`  unfiltered replay of the last hour on this host: ${all.length} events, oldest ${all[0] ? nanoToSince(all[0].nano) : '-'} (${all[0] ? Math.round(Number(until) - Number(nanoToSince(all[0].nano))) : '-'} s ago)`);
// is `since` inclusive? Ask from exactly the timeNano of the crash die event
const sinceExact = nanoToSince(dieCrash.nano);
const fromPivot: DockerEvent[] = [];
for await (const e of ndjson(
  await stream(`/events${qs({ since: sinceExact, until, filters: { ...LABEL_FILTER, type: ['container'] } })}`),
  parseEvent,
))
  fromPivot.push(e);
say(`events since=<die timeNano> ${sinceExact}: first is "${fromPivot[0]?.Action}", same event = ${fromPivot[0]?.nano === dieCrash.nano}`);
say(`timeNano ${dieCrash.nano} as a JSON number: ${dieCrash.timeNano} (safe integer: ${Number.isSafeInteger(dieCrash.timeNano)})`);

// --- check 1: restart policy unless-stopped vs no ---
const auto = await createContainer({ name: AUTO, restart: 'unless-stopped' });
await call('POST', `/containers/${auto}/start`);
await sleep(2000);
evMark = events.length;
sock = await attach(auto, { stream: true, stdin: true });
sock.write('crash\n');
sock.end();
await waitEvent(AUTO, 'die', evMark);
await waitFor('auto restarted', async () => ((await inspect(auto)).RestartCount >= 1 && (await inspect(auto)).State.Running ? true : undefined), 15_000);
say(`unless-stopped after crash: events ${events.slice(evMark).filter((e) => e.Actor.Attributes.name === AUTO).map((e) => e.Action + (e.Actor.Attributes.exitCode ? `(${e.Actor.Attributes.exitCode})` : '')).join(', ')}; RestartCount=${(await inspect(auto)).RestartCount}`);
evMark = events.length;
await call('POST', `/containers/${auto}/stop${qs({ t: 10 })}`);
await sleep(3000);
info = await inspect(auto);
say(`unless-stopped after an API stop: status=${info.State.Status} (no automatic restart)`);

// --- check 1: remove with and without volumes ---
const autoMounts = info.Mounts.map((m) => `${m.Type}:${m.Name}`);
say(`${AUTO} (no named volume) mounts: ${autoMounts.join(', ')}`);
await call('DELETE', `/containers/${auto}`);
const anonName = info.Mounts.find((m) => m.Type === 'volume')?.Name;
let anonLeft = false;
if (anonName) {
  try {
    await call('GET', `/volumes/${anonName}`);
    anonLeft = true;
  } catch {}
}
say(`DELETE without v: anonymous volume ${anonName?.slice(0, 12)} left behind = ${anonLeft}`);
if (anonName && anonLeft) {
  const vol = await call<{ Labels: Record<string, string> | null }>('GET', `/volumes/${anonName}`);
  say(`  that anonymous volume's labels: ${JSON.stringify(vol.Labels)}; removing it (created by this run)`);
  await call('DELETE', `/volumes/${anonName}`);
}
const anon = await createContainer({ name: ANON });
const anonVol = (await inspect(anon)).Mounts.find((m) => m.Type === 'volume')?.Name;
await call('DELETE', `/containers/${anon}${qs({ v: true })}`);
let anonGone = true;
try {
  await call('GET', `/volumes/${anonVol}`);
  anonGone = false;
} catch {}
say(`DELETE with v=1: anonymous volume removed = ${anonGone}`);
await call('DELETE', `/containers/${id}${qs({ v: true, force: true })}`);
let named = false;
try {
  await call('GET', `/volumes/${VOL}`);
  named = true;
} catch {}
say(`DELETE ${GAME} with v=1: named volume ${VOL} still exists = ${named}`);
await removeVolumeIfExists(VOL);

// --- check 4: OOM event ---
const oom = await createContainer({
  name: OOM,
  memory: 32 * 1024 * 1024,
  entrypoint: ['/bin/bash', '-c', 'x=$(head -c 200000000 /dev/zero | tr "\\0" a); echo done'],
});
evMark = events.length;
await call('POST', `/containers/${oom}/start`);
const dieOom = await waitEvent(OOM, 'die', evMark);
info = await inspect(oom);
say(`OOM: events ${events.slice(evMark).filter((e) => e.Actor.Attributes.name === OOM).map((e) => e.Action).join(', ')}; die exitCode=${dieOom.Actor.Attributes.exitCode}; State.OOMKilled=${info.State.OOMKilled}`);
await call('DELETE', `/containers/${oom}${qs({ v: true, force: true })}`);

tailAbort.abort();
evAbort.abort();
await sleep(200);
say(`events seen live this run: ${events.length}; actions: ${[...new Set(events.map((e) => e.Action))].join(' | ')}`);
say('lifecycle: ok');
process.exit(0);
