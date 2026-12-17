import { afterEach, describe, expect, it } from 'vitest';

import { createAccessHarness, type AccessHarness, type ErrorBody } from '../../test/access-harness.ts';

describe('allow-list and Host API guard', () => {
  let harness: AccessHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it('rejects a client outside GW_ALLOW with 403 forbidden-address', async () => {
    harness = await createAccessHarness();

    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '203.0.113.5',
    });

    expect(response.statusCode).toBe(403);
    expect(response.json<ErrorBody>().error.code).toBe('forbidden-address');
  });

  it('allows a client inside GW_ALLOW', async () => {
    harness = await createAccessHarness();

    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '192.168.1.10',
    });

    expect(response.statusCode).toBe(200);
  });

  it('allows loopback', async () => {
    harness = await createAccessHarness();

    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '127.0.0.1',
    });

    expect(response.statusCode).toBe(200);
  });

  it('rejects a disallowed Host with 403 forbidden-address naming the host', async () => {
    harness = await createAccessHarness();

    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '127.0.0.1',
      headers: { host: 'evil.example' },
    });

    expect(response.statusCode).toBe(403);
    const body = response.json<ErrorBody>();
    expect(body.error.code).toBe('forbidden-address');
    expect(body.error.message).toContain('evil.example');
  });

  it('allows an IP literal, localhost and GW_PUBLIC_HOST with the port ignored', async () => {
    harness = await createAccessHarness({ env: { GW_PUBLIC_HOST: 'gw.example.com' } });

    for (const host of ['192.168.1.5:8380', 'localhost:8380', 'gw.example.com:8380', '[::1]:8380']) {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/api/v1/health',
        remoteAddress: '127.0.0.1',
        headers: { host },
      });
      expect(response.statusCode, host).toBe(200);
    }
  });

  it('applies the allow-list to the static page too', async () => {
    harness = await createAccessHarness();

    const blocked = await harness.app.inject({
      method: 'GET',
      url: '/',
      remoteAddress: '203.0.113.5',
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json<ErrorBody>().error.code).toBe('forbidden-address');

    const allowed = await harness.app.inject({
      method: 'GET',
      url: '/',
      remoteAddress: '127.0.0.1',
    });
    expect(allowed.statusCode).toBe(200);
  });
});
