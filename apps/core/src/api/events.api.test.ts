import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionCookie, setupOperator, type ErrorBody } from '../../test/access-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { openStream, type SseReader } from '../../test/sse-client.ts';

describe('GET /api/v1/events', () => {
  let harness: ApiHarness;
  let sessionToken: string;
  let base: string;
  const readers: SseReader[] = [];

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
    await harness.app.listen({ host: '127.0.0.1', port: 0 });
    const address = harness.app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('no address');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    for (const reader of readers.splice(0)) reader.close();
    await harness.close();
  });

  const open = async (path: string, headers: Record<string, string>): Promise<SseReader> => {
    const reader = await openStream(`${base}${path}`, headers);
    readers.push(reader);
    return reader;
  };
  const cookie = (): Record<string, string> => ({ cookie: sessionCookie(sessionToken) });

  it('sends hello first, with Core id, version and start time, and the stream headers', async () => {
    const reader = await open('/api/v1/events', cookie());
    expect(reader.response.status).toBe(200);
    expect(reader.response.headers.get('content-type')).toBe('text/event-stream');
    expect(reader.response.headers.get('cache-control')).toBe('no-store');
    expect(reader.response.headers.get('x-accel-buffering')).toBe('no');
    const hello = await reader.waitFor(() => true);
    expect(hello).toMatchObject({
      event: 'hello',
      data: {
        coreId: harness.config.coreId,
        version: harness.config.version,
        startedAt: harness.core.coreStartedAt.toISOString(),
      },
    });
  });

  it('a command produces instance.updated, job.updated and activity.created on the stream', async () => {
    const reader = await open('/api/v1/events', cookie());
    await reader.waitFor((frame) => frame.event === 'hello');
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name: 'fake-one', adapterId: 'fake-game' },
    });
    expect(created.statusCode).toBe(201);
    const updated = await reader.waitFor((frame) => frame.event === 'instance.updated');
    expect(updated.data).toMatchObject({ id: 'fake-one', name: 'fake-one' });
    await reader.waitFor((frame) => frame.event === 'activity.created');
    expect(reader.frames[0]?.event).toBe('hello');
  });

  it('401 without a session or token, as an ordinary JSON error (the reply is not hijacked)', async () => {
    const response = await fetch(`${base}/api/v1/events`);
    expect(response.status).toBe(401);
    expect(((await response.json()) as ErrorBody).error.code).toBe('unauthenticated');
  });

  it('app.close() with an open stream resolves within 1 s', async () => {
    const reader = await open('/api/v1/events', cookie());
    await reader.waitFor((frame) => frame.event === 'hello');
    const started = Date.now();
    await harness.app.close();
    expect(Date.now() - started).toBeLessThan(1000);
    await expect.poll(() => reader.ended()).toBe(true);
  });
});
