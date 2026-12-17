import { afterEach, describe, expect, it } from 'vitest';

import { resolveAuthMode } from './auth.ts';
import { statusForCode } from './errors.ts';
import { AppError } from '../app/errors.ts';
import { createAccessHarness, type AccessHarness, type ErrorBody } from '../../test/access-harness.ts';

describe('allow-list and Host API guard', () => {
  let harness: AccessHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it('denies a missing auth mode under /api and /mcp in the guard resolution', () => {
    for (const url of ['/api/v1/instances', '/api', '/mcp', '/mcp/tools']) {
      let caught: unknown;
      try {
        resolveAuthMode(undefined, url);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe('unauthenticated');
      expect(statusForCode((caught as AppError).code)).toBe(401);
    }
    expect(resolveAuthMode(undefined, '/')).toBe('public');
    expect(resolveAuthMode(undefined, '/assets/app.js')).toBe('public');
  });

  it('fails server startup when a route under /api or /mcp omits config.auth, naming the route', async () => {
    const active = await createAccessHarness();
    harness = active;

    expect(() => active.app.get('/api/v1/_test/no-auth', () => ({ ok: true }))).toThrow(/\/api\/v1\/_test\/no-auth/);
    expect(() => active.app.get('/mcp/no-auth', () => ({ ok: true }))).toThrow(/\/mcp\/no-auth/);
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
