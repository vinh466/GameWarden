import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InstanceSummary } from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionCookie, setupOperator, type ErrorBody } from '../../test/access-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { openStream, type SseReader } from '../../test/sse-client.ts';

describe('instance console API', () => {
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
    await harness.core.console.start();
  });

  afterEach(async () => {
    for (const reader of readers.splice(0)) reader.close();
    await harness.close();
  });

  const cookie = (): Record<string, string> => ({ cookie: sessionCookie(sessionToken) });
  const post = (id: string, payload: unknown) =>
    harness.app.inject({
      method: 'POST',
      url: `/api/v1/instances/${id}/console`,
      headers: sessionHeaders(sessionToken),
      payload: payload as Record<string, unknown>,
    });

  async function createInstance(adapterId: string, name: string, start: boolean): Promise<string> {
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name, adapterId },
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ instance: InstanceSummary }>().instance;
    await harness.drive();
    if (start) {
      const started = await harness.app.inject({
        method: 'POST',
        url: `/api/v1/instances/${id}/actions/start`,
        headers: sessionHeaders(sessionToken),
      });
      expect(started.statusCode).toBe(200);
      await harness.drive();
    }
    return id;
  }

  it('streams state, history and live lines; Last-Event-ID resumes without a duplicate', async () => {
    const id = await createInstance('fake-game', 'fake-one', true);
    harness.runtime.pushLog(id, 'first');
    await harness.elapse(1);
    harness.runtime.pushLog(id, 'second');
    await harness.elapse(1);

    const reader = await openStream(`${base}/api/v1/instances/${id}/console`, cookie());
    readers.push(reader);
    expect(reader.response.headers.get('content-type')).toBe('text/event-stream');
    await reader.waitFor((frame) => frame.event === 'state');
    const lines = reader.frames.filter((frame) => frame.event === 'line');
    expect(lines.map((frame) => (frame.data as { text: string }).text)).toEqual(['first', 'second']);
    expect(lines[0]?.id).toMatch(/^2026-01-01T00:00:\d\d/);
    expect(lines[0]?.data).toMatchObject({ stream: 'stdout' });
    reader.close();

    harness.runtime.pushLog(id, 'third');
    await harness.elapse(1);
    const resumed = await openStream(`${base}/api/v1/instances/${id}/console`, {
      ...cookie(),
      'last-event-id': lines[1]?.id ?? '',
    });
    readers.push(resumed);
    await resumed.waitFor((frame) => frame.event === 'state');
    expect(
      resumed.frames.filter((frame) => frame.event === 'line').map((f) => (f.data as { text: string }).text),
    ).toEqual(['third']);
    harness.runtime.pushLog(id, 'fourth');
    await resumed.waitFor((frame) => frame.event === 'line' && (frame.data as { text: string }).text === 'fourth');
  });

  it('POST then GET: the line sent and the reply of the game travel the real routes', async () => {
    const id = await createInstance('fake-game', 'fake-one', true);
    const reader = await openStream(`${base}/api/v1/instances/${id}/console`, cookie());
    readers.push(reader);
    await reader.waitFor((frame) => frame.event === 'state');
    expect((await post(id, { line: 'save' })).statusCode).toBe(204);
    expect(harness.runtime.stdinWrites(id)).toEqual(['save']);
    harness.runtime.pushLog(id, "Saving world 'world' (command)");
    const frame = await reader.waitFor((f) => f.event === 'line');
    expect(frame.data).toMatchObject({ text: "Saving world 'world' (command)" });
  });

  it('404 for an unknown instance before any stream; 401 without credentials', async () => {
    const missing = await fetch(`${base}/api/v1/instances/nope/console`, { headers: cookie() });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as ErrorBody).error.code).toBe('not-found');
    const anonymous = await fetch(`${base}/api/v1/instances/nope/console`);
    expect(anonymous.status).toBe(401);
  });

  it('POST writes the line to stdin and records instance.console', async () => {
    const id = await createInstance('fake-game', 'fake-one', true);
    const response = await post(id, { line: 'save' });
    expect(response.statusCode).toBe(204);
    expect(harness.runtime.stdinWrites(id)).toEqual(['save']);
    const row = (await harness.activityRows()).find((entry) => entry.action === 'instance.console');
    expect(row).toMatchObject({ actor: 'operator', instanceId: id, details: { line: 'save' } });
  });

  it('POST validates the line: empty, over 1000 characters, line breaks and extra keys are 400 invalid', async () => {
    const id = await createInstance('fake-game', 'fake-one', true);
    for (const payload of [{ line: '' }, { line: 'x'.repeat(1001) }, { line: 'a\nb' }, { line: 'a\rb' }, {}]) {
      const response = await post(id, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorBody>().error.code).toBe('invalid');
    }
    expect((await post(id, { line: 'x'.repeat(1000) })).statusCode).toBe(204);
  });

  it('POST is 400 invalid "This game has no console input" when the adapter has no stdin', async () => {
    const id = await createInstance('palworld', 'pal-one', false);
    const response = await post(id, { line: 'save' });
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'invalid',
      message: 'This game has no console input',
    });
  });

  it('POST is 409 not-running when the instance is stopped, 404 for an unknown one, 401/403 without a session', async () => {
    const id = await createInstance('fake-game', 'fake-one', false);
    const stopped = await post(id, { line: 'save' });
    expect(stopped.statusCode).toBe(409);
    expect(stopped.json<ErrorBody>().error.code).toBe('not-running');
    expect((await post('nope', { line: 'save' })).statusCode).toBe(404);
    const anonymous = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/instances/${id}/console`,
      payload: { line: 'save' },
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it('app.close() with an open console stream resolves within 1 s', async () => {
    const id = await createInstance('fake-game', 'fake-one', true);
    const reader = await openStream(`${base}/api/v1/instances/${id}/console`, cookie());
    readers.push(reader);
    await reader.waitFor((frame) => frame.event === 'state');
    const started = Date.now();
    await harness.app.close();
    expect(Date.now() - started).toBeLessThan(1000);
    await expect.poll(() => reader.ended()).toBe(true);
  });
});
