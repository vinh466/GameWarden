import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { openStream } from '../../test/sse-client.ts';
import { MAX_BUFFERED_BYTES, openSse, registerSseLifecycle, type SseStream } from './sse.ts';

let app: FastifyInstance;
let current: SseStream | undefined;
let valid = true;

async function serve(intervals: { recheckMs?: number; keepaliveMs?: number }): Promise<string> {
  app = Fastify();
  registerSseLifecycle(app);
  app.get('/s', (request, reply) => {
    current = openSse(request, reply, { recheck: () => Promise.resolve(valid), intervals });
    current.send({ event: 'hello', data: { ok: true } });
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (typeof address !== 'object' || address === null) throw new Error('no address');
  return `http://127.0.0.1:${address.port}/s`;
}

afterEach(async () => {
  valid = true;
  current = undefined;
  await app.close();
});

describe('openSse', () => {
  it('writes id, event and one JSON line of data', async () => {
    const url = await serve({});
    const reader = await openStream(url);
    await reader.waitFor((frame) => frame.event === 'hello');
    current?.send({ event: 'line', id: '7', data: { text: 'a\nb' } });
    const frame = await reader.waitFor((f) => f.event === 'line');
    expect(frame).toEqual({ event: 'line', id: '7', data: { text: 'a\nb' } });
    reader.close();
  });

  it('ends the stream and runs onClose when the recheck fails', async () => {
    const url = await serve({ recheckMs: 30 });
    const reader = await openStream(url);
    await reader.waitFor((frame) => frame.event === 'hello');
    let closed = false;
    current?.onClose(() => {
      closed = true;
    });
    valid = false;
    await expect.poll(() => reader.ended()).toBe(true);
    expect(closed).toBe(true);
  });

  it('runs onClose when the client disconnects', async () => {
    const url = await serve({});
    const reader = await openStream(url);
    await reader.waitFor((frame) => frame.event === 'hello');
    let closed = false;
    current?.onClose(() => {
      closed = true;
    });
    reader.close();
    await expect.poll(() => closed).toBe(true);
    expect(current?.send({ event: 'x', data: 1 })).toBe(false);
  });

  it('ends a stream whose unread buffer passes 1 MiB', async () => {
    const url = await serve({});
    // A client that never reads: raw socket, request sent, nothing consumed.
    const { connect } = await import('node:net');
    const { port } = new URL(url);
    const socket = connect({ host: '127.0.0.1', port: Number(port) });
    socket.pause();
    socket.write('GET /s HTTP/1.1\r\nhost: 127.0.0.1\r\naccept: text/event-stream\r\n\r\n');
    await expect.poll(() => current !== undefined).toBe(true);
    const chunk = 'x'.repeat(64 * 1024);
    for (let i = 0; i < 400 && !current?.closed; i += 1) {
      current?.send({ event: 'line', data: chunk });
      if (i % 20 === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(current?.closed).toBe(true);
    expect(MAX_BUFFERED_BYTES).toBe(1024 * 1024);
    socket.destroy();
  });
});
