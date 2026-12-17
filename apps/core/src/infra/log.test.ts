import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import type { LogLevel } from '../config.ts';
import { registerSecret } from '../shared/redact.ts';
import { createLogger, LOG_RING_SIZE, MAX_RING_STRING_LENGTH } from './log.ts';

function setup(level: LogLevel = 'debug') {
  const written: string[] = [];
  const logging = createLogger({ logLevel: level }, { write: (text) => written.push(text) });
  const stream = logging.logger.stream;
  if (!stream) throw new Error('createLogger did not return a stream');
  const emit = (entry: Record<string, unknown>): void => {
    stream.write(`${JSON.stringify(entry)}\n`);
  };
  return { ...logging, written, emit, stream };
}

describe('core logger', () => {
  it('writes every line to stdout but the ring keeps only the last 2000 entries', () => {
    const { written, emit, logRing } = setup();
    for (let index = 0; index < LOG_RING_SIZE + 5; index += 1) {
      emit({ level: 30, time: index, msg: `line ${index}` });
    }

    expect(written).toHaveLength(LOG_RING_SIZE + 5);
    const kept = logRing.query();
    expect(kept).toHaveLength(LOG_RING_SIZE);
    expect(kept[0]?.msg).toBe('line 5');
    expect(kept.at(-1)?.msg).toBe(`line ${LOG_RING_SIZE + 4}`);
    expect(logRing.query({ limit: 3 }).map((entry) => entry.msg)).toEqual([
      `line ${LOG_RING_SIZE + 2}`,
      `line ${LOG_RING_SIZE + 3}`,
      `line ${LOG_RING_SIZE + 4}`,
    ]);
  });

  it('filters by instanceId, jobId, and level as a minimum', () => {
    const { emit, logRing } = setup();
    emit({ level: 30, msg: 'pal info', instanceId: 'pal-one', jobId: 'job-a' });
    emit({ level: 40, msg: 'pal warn', instanceId: 'pal-one', jobId: 'job-b' });
    emit({ level: 50, msg: 'other error', instanceId: 'pal-two', jobId: 'job-a' });
    emit({ level: 20, msg: 'pal debug', instanceId: 'pal-one', jobId: 'job-c' });

    expect(logRing.query({ instanceId: 'pal-one' }).map((entry) => entry.msg)).toEqual([
      'pal info',
      'pal warn',
      'pal debug',
    ]);
    expect(logRing.query({ jobId: 'job-a' }).map((entry) => entry.msg)).toEqual(['pal info', 'other error']);
    expect(logRing.query({ level: 'warn' }).map((entry) => entry.msg)).toEqual(['pal warn', 'other error']);
    expect(logRing.query({ instanceId: 'pal-one', jobId: 'job-a', level: 'info' }).map((entry) => entry.msg)).toEqual([
      'pal info',
    ]);
    expect(logRing.query({ limit: 0 })).toEqual([]);
  });

  it('redacts a registered secret inside a message in stdout and the ring, even when JSON-escaped', () => {
    const secret = 's3cr"et\\va1u3';
    registerSecret(secret);
    const { written, emit, logRing } = setup();
    emit({
      level: 40,
      msg: `leaked ${secret} here`,
      adminPassword: 'short',
      nested: { apiToken: secret },
    });

    const line = written[0] ?? '';
    expect(line).not.toContain(secret);
    expect(line).not.toContain('s3cr\\"et');
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed.msg).toBe('leaked •••• here');
    expect(parsed.adminPassword).toBe('••••');
    expect(parsed.nested).toEqual({ apiToken: '••••' });
    const entry = logRing.query()[0];
    expect(entry?.msg).toBe('leaked •••• here');
    expect(JSON.stringify(entry)).not.toContain(secret);
    expect(JSON.stringify(entry)).toContain('••••');
  });

  it('keeps the first-run setup token line on stdout only even when a secret matches its prefix', () => {
    registerSecret('First-run');
    const { written, emit, logRing } = setup();
    const message = 'First-run setup token: A1b2C3d4E5f6G7h8I9j0K1l2';
    emit({ level: 40, msg: message });
    emit({ level: 30, msg: 'ordinary line' });

    expect(written.join('')).toContain('•••• setup token: A1b2C3d4E5f6G7h8I9j0K1l2');
    expect(logRing.query().map((entry) => entry.msg)).toEqual(['ordinary line']);
  });

  it('returns copies so mutating a query result does not change subsequent queries', () => {
    const { emit, logRing } = setup();
    emit({ level: 30, msg: 'original', nested: { value: 'keep' } });

    const first = logRing.query();
    const entry = first[0];
    if (!entry) throw new Error('expected one ring entry');
    entry.msg = 'changed';
    (entry.nested as { value: string }).value = 'changed';
    first.push({ level: 50, msg: 'injected' });

    const next = logRing.query();
    expect(next).toHaveLength(1);
    expect(next[0]?.msg).toBe('original');
    expect(next[0]?.nested).toEqual({ value: 'keep' });
  });

  it('drops an unparseable line to a fixed error line instead of writing it to stdout or the ring', () => {
    const secret = 'two-lines-secret-7a2c';
    registerSecret(secret);
    const { written, logRing, stream } = setup();
    stream.write(
      `${JSON.stringify({ level: 30, msg: `say ${secret}` })}${JSON.stringify({ level: 30, msg: 'next' })}\n`,
    );

    expect(written).toEqual(['{"level":50,"msg":"unparseable log line dropped"}\n']);
    expect(written.join('')).not.toContain(secret);
    expect(logRing.query()).toEqual([]);
  });

  it('truncates every string value in a ring entry to 4096 characters while stdout keeps the full line', () => {
    const { written, emit, logRing } = setup();
    const big = 'x'.repeat(5 * 1024 * 1024);
    emit({ level: 30, msg: big, nested: { text: big }, list: [big] });

    expect(written[0]?.length).toBeGreaterThan(big.length);
    expect((JSON.parse(written[0] ?? '{}') as { msg?: string }).msg).toBe(big);
    const entry = logRing.query()[0];
    expect(entry?.msg?.length).toBe(MAX_RING_STRING_LENGTH + 1);
    expect(entry?.msg?.endsWith('…')).toBe(true);
    expect(entry?.msg?.startsWith('x'.repeat(100))).toBe(true);
    expect((entry?.nested as { text: string }).text.length).toBe(MAX_RING_STRING_LENGTH + 1);
    expect((entry?.list as string[])[0]?.length).toBe(MAX_RING_STRING_LENGTH + 1);
  });

  it('works with Fastify and its child loggers', async () => {
    const logging = setup();
    const app = Fastify({ logger: logging.logger });
    app.log.info({ instanceId: 'pal-one', jobId: 'job-a' }, 'job line');
    app.log.child({ reqId: 'req-123' }).warn('request line');
    await app.close();

    expect(logging.logRing.query({ instanceId: 'pal-one', jobId: 'job-a' }).map((entry) => entry.msg)).toEqual([
      'job line',
    ]);
    expect(logging.logRing.query({ level: 'warn' }).map((entry) => entry.msg)).toEqual(['request line']);
    expect(logging.logRing.query().find((entry) => entry.msg === 'request line')).toMatchObject({ reqId: 'req-123' });
  });

  it('request log lines carry reqId', async () => {
    const logging = setup();
    const app = Fastify({ logger: logging.logger });
    app.get('/ping', () => ({ ok: true }));
    await app.inject({ method: 'GET', url: '/ping' });
    await app.close();

    const requestLine = logging.logRing.query().find((entry) => typeof entry.reqId === 'string');
    expect(requestLine).toBeDefined();
    expect(requestLine?.msg).toBe('incoming request');
  });
});
