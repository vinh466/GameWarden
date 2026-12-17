import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { settle } from '../../test/app-harness.ts';
import { createCoreHarness, INSTANCE_ID as ID, type CoreHarness } from '../../test/core-harness.ts';
import type { Core } from './core.ts';
import type { ConsoleMessage } from './console.ts';
import { registerSecret } from '../shared/redact.ts';

let h: CoreHarness;
let core: Core;

beforeEach(async () => {
  h = await createCoreHarness();
  await h.insertRunning();
});
afterEach(async () => {
  core.console.close();
  await h.close(() => Promise.resolve());
});

const SPEC = {
  image: 'fake',
  env: {},
  ports: [],
  volumes: [],
  memoryLimitBytes: null,
  stopTimeoutSec: 10,
  labels: {},
};

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await settle();
}

/** A running container and a started console; `ringSize` lowers the ring. */
async function boot(ringSize?: number): Promise<void> {
  core = h.newCore(undefined, ringSize === undefined ? {} : { consoleRingSize: ringSize });
  await h.runtime.ensure(ID, SPEC);
  await h.runtime.start(ID);
  await core.console.start();
  await flush();
}

/** One log line per millisecond, so each has its own timestamp. */
async function push(count: number, from = 0): Promise<void> {
  for (let i = from; i < from + count; i += 1) {
    h.clock.advance(1);
    h.runtime.pushLog(ID, `line ${i}`);
    if (i % 50 === 0) await flush();
  }
  await flush();
}

async function connect(lastEventId?: string): Promise<ConsoleMessage[]> {
  const messages: ConsoleMessage[] = [];
  core.console.subscribe(ID, lastEventId, (message) => messages.push(message));
  await flush();
  return messages;
}

const texts = (messages: ConsoleMessage[]): string[] =>
  messages.flatMap((message) => (message.type === 'line' ? [message.entry.text] : []));
const ids = (messages: ConsoleMessage[]): string[] =>
  messages.flatMap((message) => (message.type === 'line' ? [message.entry.id] : []));

describe('console service', () => {
  it('ring keeps the last 1000 lines', async () => {
    await boot();
    await push(1100);
    const lines = texts(await connect());
    expect(lines).toHaveLength(1000);
    expect(lines[0]).toBe('line 100');
    expect(lines.at(-1)).toBe('line 1099');
  });

  it('tail returns copies of the last lines without subscribing', async () => {
    await boot();
    await push(5);
    const logsBefore = h.runtime.calls.filter((call) => call.method === 'logs').length;
    const tail = core.console.tail(ID, 3);
    expect(tail.map((entry) => entry.text)).toEqual(['line 2', 'line 3', 'line 4']);
    expect(core.console.tail(ID, 0)).toEqual([]);
    expect(core.console.tail('missing-one', 3)).toEqual([]);
    if (tail[0]) tail[0].text = 'changed';
    expect(core.console.tail(ID, 3)[0]?.text).toBe('line 2');
    expect(h.runtime.calls.filter((call) => call.method === 'logs')).toHaveLength(logsBefore);
  });

  it('a new subscriber gets the ring, then a state event, then live lines', async () => {
    await boot();
    await push(2);
    const messages = await connect();
    expect(messages.map((message) => message.type)).toEqual(['line', 'line', 'state']);
    expect(messages.at(-1)).toEqual({ type: 'state', running: true });
    await push(1, 2);
    expect(texts(messages)).toEqual(['line 0', 'line 1', 'line 2']);
  });

  it('resume: an id in the ring replays only the lines after it', async () => {
    await boot();
    await push(10);
    const all = ids(await connect());
    const messages = await connect(all[6]);
    expect(texts(messages)).toEqual(['line 7', 'line 8', 'line 9']);
  });

  it('resume: an id older than the ring reads the gap from the runtime, with no gap and no duplicate', async () => {
    await boot(5);
    await push(20);
    const first = ids(await connect());
    expect(first).toHaveLength(5);
    // Line 3's id: one millisecond per line after the first advance.
    const id3 = '2026-01-01T00:00:00.004000000Z';
    const messages = await connect(id3);
    expect(texts(messages)).toEqual(Array.from({ length: 16 }, (_, i) => `line ${i + 4}`));
    expect(messages.some((message) => message.type === 'reset')).toBe(false);
    expect(new Set(ids(messages)).size).toBe(16);
  });

  it('resume: lines pushed while the gap is being read cause no gap and no duplicate', async () => {
    await boot(5);
    await push(15);
    // Hold the gap read (the only non-follow logs call) until three more lines have entered the ring.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = h.runtime.logs.bind(h.runtime);
    h.runtime.logs = (instanceId, opts) => {
      if (opts.follow) return original(instanceId, opts);
      return (async function* () {
        await gate;
        yield* original(instanceId, opts);
      })();
    };
    const messages: ConsoleMessage[] = [];
    core.console.subscribe(ID, '2026-01-01T00:00:00.004000000Z', (message) => messages.push(message));
    await push(3, 15);
    release();
    await flush();
    expect(texts(messages)).toEqual(Array.from({ length: 14 }, (_, i) => `line ${i + 4}`));
    expect(new Set(ids(messages)).size).toBe(14);
  });

  it('an event stream that fails while the reconnect sync fails is not an unhandled rejection; it retries', async () => {
    await boot();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const opened = () => h.runtime.calls.filter((call) => call.method === 'events').length;
      const before = opened();
      const list = h.runtime.list.bind(h.runtime);
      h.runtime.list = () => Promise.reject(new Error('docker is down'));
      h.runtime.endEvents(new Error('socket closed'));
      await flush();
      h.clock.advance(1000); // reconnect: events() opens, sync() fails
      await flush();
      expect(opened()).toBe(before + 1);
      h.clock.advance(2000); // back-off grew
      await flush();
      expect(opened()).toBe(before + 2);
      h.runtime.list = list;
      h.clock.advance(5000);
      await flush();
      expect(opened()).toBe(before + 3);
      await push(1);
      expect(texts(await connect())).toEqual(['line 0']);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('resume: an unknown (newer) or malformed id sends reset, then the ring', async () => {
    await boot();
    await push(3);
    for (const bad of ['2030-01-01T00:00:00.000000000Z', 'garbage']) {
      const messages = await connect(bad);
      expect(messages[0]).toEqual({ type: 'reset' });
      expect(texts(messages)).toEqual(['line 0', 'line 1', 'line 2']);
    }
  });

  it('resume: a gap longer than 5000 lines sends reset and the ring', async () => {
    await boot(5);
    await push(5200);
    const messages = await connect('2026-01-01T00:00:00.001000000Z');
    expect(messages[0]).toEqual({ type: 'reset' });
    expect(texts(messages)).toHaveLength(5);
  });

  it('repeated timestamps get ~1, ~2 and resume works across them', async () => {
    await boot();
    h.runtime.pushLog(ID, 'a');
    h.runtime.pushLog(ID, 'b');
    h.runtime.pushLog(ID, 'c');
    await flush();
    const messages = await connect();
    const [a, b, c] = ids(messages);
    expect(b).toBe(`${a}~1`);
    expect(c).toBe(`${a}~2`);
    expect(texts(await connect(b))).toEqual(['c']);
  });

  it('a restarted container keeps its old log: no duplicate lines after the follower re-opens', async () => {
    await boot();
    await push(3);
    await h.runtime.stop(ID, 10);
    await flush();
    await h.runtime.start(ID);
    await flush();
    await push(2, 3);
    const lines = texts(await connect());
    expect(lines).toEqual(['line 0', 'line 1', 'line 2', 'line 3', 'line 4']);
    const logCalls = h.runtime.calls.filter((call) => call.method === 'logs');
    expect((logCalls.at(-1)?.args[1] as { since?: string }).since).toBe('2025-12-31T23:59:59.003000000Z');
  });

  it('state events follow the container', async () => {
    await boot();
    const messages = await connect();
    await h.runtime.stop(ID, 10);
    await flush();
    await h.runtime.start(ID);
    await flush();
    const states = messages.flatMap((message) => (message.type === 'state' ? [message.running] : []));
    expect(states).toEqual([true, false, true]);
  });

  it('redacts registered secrets when a line enters the ring', async () => {
    await boot();
    registerSecret('hunter2-console-secret');
    h.runtime.pushLog(ID, 'password is hunter2-console-secret');
    await flush();
    expect(texts(await connect()).join('')).not.toContain('hunter2-console-secret');
  });

  it('instance.removed ends its streams and drops the ring', async () => {
    await boot();
    await push(2);
    const messages = await connect();
    core.events.emit({ type: 'instance.removed', data: { id: ID } });
    expect(messages.at(-1)).toEqual({ type: 'end' });
    expect(texts(await connect())).toEqual([]);
  });

  describe('stdin', () => {
    beforeEach(async () => {
      await h.instances.update(ID, { state: 'running' });
    });

    it('writes through one cached handle and records the activity', async () => {
      await boot();
      await core.console.sendLine(ID, 'save', 'operator');
      await core.console.sendLine(ID, 'info', 'operator');
      expect(h.runtime.stdinWrites(ID)).toEqual(['save', 'info']);
      expect(h.runtime.calls.filter((call) => call.method === 'stdin')).toHaveLength(1);
      const row = (await h.activity.list()).find((entry) => entry.action === 'instance.console');
      expect(row).toMatchObject({ actor: 'operator', instanceId: ID, details: { line: 'info' } });
    });

    it('reopens once and retries on a write error; a second failure is not-running', async () => {
      await boot();
      h.runtime.failStdinWrites(ID, 1);
      await core.console.sendLine(ID, 'save', 'operator');
      expect(h.runtime.stdinWrites(ID)).toEqual(['save']);
      expect(h.runtime.calls.filter((call) => call.method === 'stdin')).toHaveLength(2);
      h.runtime.failStdinWrites(ID, 2);
      await expect(core.console.sendLine(ID, 'save', 'operator')).rejects.toMatchObject({ code: 'not-running' });
    });

    it('drops the cached handle on start', async () => {
      await boot();
      await core.console.sendLine(ID, 'save', 'operator');
      await h.runtime.stop(ID, 10);
      await h.runtime.start(ID);
      await flush();
      await core.console.sendLine(ID, 'save', 'operator');
      expect(h.runtime.calls.filter((call) => call.method === 'stdin')).toHaveLength(2);
    });

    it('concurrent writes share one open', async () => {
      await boot();
      await Promise.all([core.console.sendLine(ID, 'a', 'operator'), core.console.sendLine(ID, 'b', 'operator')]);
      expect(h.runtime.calls.filter((call) => call.method === 'stdin')).toHaveLength(1);
    });

    it('409 not-running when the instance is stopped', async () => {
      await boot();
      await h.instances.update(ID, { state: 'stopped' });
      await expect(core.console.sendLine(ID, 'save', 'operator')).rejects.toMatchObject({ code: 'not-running' });
    });
  });
});
