import { afterEach, describe, expect, it } from 'vitest';

import {
  createAccessHarness,
  listActivity,
  sessionCookie,
  setupOperator,
  type AccessHarness,
  type ErrorBody,
} from '../../test/access-harness.ts';

const SAME_ORIGIN = 'http://localhost';

describe('API tokens', () => {
  let harness: AccessHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  function registerTestRoutes(active: AccessHarness): void {
    active.app.get('/api/v1/_test/any-get', { config: { auth: 'any' } }, () => ({ ok: true }));
    active.app.get('/api/v1/_test/session-get', { config: { auth: 'session' } }, () => ({ ok: true }));
    active.app.post('/api/v1/_test/any-post', { config: { auth: 'any' } }, () => ({ ok: true }));
  }

  async function createToken(active: AccessHarness, sessionToken: string, name = 'agent') {
    return active.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: { cookie: sessionCookie(sessionToken), origin: SAME_ORIGIN },
      payload: { name, scope: 'read' },
    });
  }

  async function listTokens(active: AccessHarness, sessionToken: string) {
    return active.app.inject({
      method: 'GET',
      url: '/api/v1/tokens',
      headers: { cookie: sessionCookie(sessionToken) },
    });
  }

  it('creates a read token shown once and never includes its value in the list', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);

    const created = await createToken(harness, sessionToken);
    expect(created.statusCode).toBe(201);
    const body = created.json<{
      id: string;
      name: string;
      scope: string;
      token: string;
      lastUsedAt: string | null;
      revokedAt: string | null;
    }>();
    expect(body.token).toMatch(/^gw_[A-Za-z0-9]{32}$/);
    expect(body.name).toBe('agent');
    expect(body.scope).toBe('read');
    expect(body.lastUsedAt).toBeNull();
    expect(body.revokedAt).toBeNull();

    const list = await listTokens(harness, sessionToken);
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(body.token);
    const listed = list.json<{ tokens: Array<Record<string, unknown>> }>();
    expect(listed.tokens).toHaveLength(1);
    expect(listed.tokens[0]).toMatchObject({ id: body.id, name: 'agent', scope: 'read' });
    expect(listed.tokens[0]).not.toHaveProperty('token');
    expect(listed.tokens[0]).not.toHaveProperty('tokenHash');

    const rows = await listActivity(harness);
    expect(rows.some((row) => row.action === 'token.created')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(body.token);
  });

  it('lets a read token call GET any and /auth/me but returns 403 on session and write routes', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);
    registerTestRoutes(harness);
    const created = await createToken(harness, sessionToken);
    const { token } = created.json<{ token: string }>();
    const headers = { authorization: `Bearer ${token}` };

    const anyGet = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/_test/any-get',
      headers,
    });
    expect(anyGet.statusCode).toBe(200);

    const me = await harness.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ kind: 'token', name: 'agent', scope: 'read' });

    const sessionGet = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/_test/session-get',
      headers,
    });
    expect(sessionGet.statusCode).toBe(403);
    expect(sessionGet.json<ErrorBody>().error.code).toBe('forbidden');

    const anyPost = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/_test/any-post',
      headers,
    });
    expect(anyPost.statusCode).toBe(403);
    expect(anyPost.json<ErrorBody>().error.code).toBe('forbidden');

    const tokensPost = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers,
      payload: { name: 'nope', scope: 'read' },
    });
    expect(tokensPost.statusCode).toBe(403);
    expect(tokensPost.json<ErrorBody>().error.code).toBe('forbidden');

    const missing = await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get' });
    expect(missing.statusCode).toBe(401);
    expect(missing.json<ErrorBody>().error.code).toBe('unauthenticated');

    const badToken = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/_test/any-get',
      headers: { authorization: 'Bearer gw_invalid' },
    });
    expect(badToken.statusCode).toBe(401);
  });

  it('returns 401 after revocation and records token.revoked', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);
    registerTestRoutes(harness);
    const created = await createToken(harness, sessionToken);
    const body = created.json<{ id: string; token: string }>();
    const headers = { authorization: `Bearer ${body.token}` };

    expect((await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get', headers })).statusCode).toBe(200);

    const revoked = await harness.app.inject({
      method: 'DELETE',
      url: `/api/v1/tokens/${body.id}`,
      headers: { cookie: sessionCookie(sessionToken), origin: SAME_ORIGIN },
    });
    expect(revoked.statusCode).toBe(204);

    const after = await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get', headers });
    expect(after.statusCode).toBe(401);
    expect(after.json<ErrorBody>().error.code).toBe('unauthenticated');

    const me = await harness.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
    expect(me.statusCode).toBe(401);

    const sessionRoute = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/_test/session-get',
      headers,
    });
    expect(sessionRoute.statusCode).toBe(401);

    const rows = await listActivity(harness);
    expect(rows.some((row) => row.action === 'token.revoked')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(body.token);
  });

  it('writes last_used_at at most once a minute', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);
    registerTestRoutes(harness);
    const created = await createToken(harness, sessionToken);
    const body = created.json<{ id: string; token: string }>();
    const headers = { authorization: `Bearer ${body.token}` };

    await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get', headers });
    let listed = (await listTokens(harness, sessionToken)).json<{
      tokens: Array<{ id: string; lastUsedAt: string | null }>;
    }>();
    expect(listed.tokens[0]?.lastUsedAt).toBe('2026-01-01T00:00:00.000Z');

    harness.clock.advance(30_000);
    await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get', headers });
    listed = (await listTokens(harness, sessionToken)).json();
    expect(listed.tokens[0]?.lastUsedAt).toBe('2026-01-01T00:00:00.000Z');

    harness.clock.advance(31_000);
    await harness.app.inject({ method: 'GET', url: '/api/v1/_test/any-get', headers });
    listed = (await listTokens(harness, sessionToken)).json();
    expect(listed.tokens[0]?.lastUsedAt).toBe('2026-01-01T00:01:01.000Z');
  });

  it('accepts only the read scope in the schema', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: { cookie: sessionCookie(sessionToken), origin: SAME_ORIGIN },
      payload: { name: 'dev-token', scope: 'dev' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.code).toBe('invalid');
  });
});
