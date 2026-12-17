import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import type { LogLevel } from '../config.ts';
import { registerSecret } from '../shared/redact.ts';
import { createLogger, LOG_RING_SIZE } from './log.ts';

function setup(level: LogLevel = 'debug') {
  const written: string[] = [];
  const logging = createLogger({ logLevel: level }, { write: (text) => written.push(text) });
  const stream = logging.logger.stream;
  if (!stream) throw new Error('createLogger did not return a stream');
  const emit = (entry: Record<string, unknown>): void => {
    stream.write(`${JSON.stringify(entry)}\n`);
  };
  return { ...logging, written, emit };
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

  it('keeps the first-run setup token line on stdout only, never in the ring', () => {
    const { written, emit, logRing } = setup();
    const message = 'First-run setup token: A1b2C3d4E5f6G7h8I9j0K1l2';
    emit({ level: 40, msg: message });
    emit({ level: 30, msg: 'ordinary line' });

    expect(written.join('')).toContain(message);
    expect(logRing.query().map((entry) => entry.msg)).toEqual(['ordinary line']);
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
