import { afterEach, describe, expect, it } from 'vitest';

import {
  TEST_PASSWORD,
  TEST_USERNAME,
  cookieFromSetCookie,
  createAccessHarness,
  listActivity,
  readSession,
  sessionCookie,
  sessionIdFor,
  setupOperator,
  type AccessHarness,
  type ErrorBody,
} from '../../test/access-harness.ts';

const SAME_ORIGIN = 'http://localhost';

describe('login, sessions and CSRF API', () => {
  let harness: AccessHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  async function login(active: AccessHarness, username: string, password: string, remoteAddress = '127.0.0.1') {
    return active.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress,
      payload: { username, password },
    });
  }

  it('signs in with a session cookie and records operator.login', async () => {
    harness = await createAccessHarness();
    await setupOperator(harness);

    const response = await login(harness, TEST_USERNAME, TEST_PASSWORD);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ username: TEST_USERNAME });
    const setCookie = cookieFromSetCookie(response.headers['set-cookie']);
    expect(setCookie).toContain('gw_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');

    const rows = await listActivity(harness);
    expect(rows.some((row) => row.action === 'operator.login' && row.result === 'ok')).toBe(true);
  });

  it('throttles after five failed logins in 15 minutes with 429 too-many-attempts', async () => {
    harness = await createAccessHarness();
    await setupOperator(harness);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await login(harness, TEST_USERNAME, 'wrong-password');
      expect(response.statusCode).toBe(401);
      expect(response.json<ErrorBody>().error.code).toBe('unauthenticated');
    }

    const blocked = await login(harness, TEST_USERNAME, 'wrong-password');
    expect(blocked.statusCode).toBe(429);
    const body = blocked.json<{ error: { code: string; details: { retryAfterSec: number } } }>();
    expect(body.error.code).toBe('too-many-attempts');
    expect(body.error.details.retryAfterSec).toBe(900);

    const failedRows = (await listActivity(harness)).filter((row) => row.action === 'operator.login-failed');
    expect(failedRows).toHaveLength(5);

    harness.clock.advance(15 * 60 * 1000);
    const afterWindow = await login(harness, TEST_USERNAME, TEST_PASSWORD);
    expect(afterWindow.statusCode).toBe(200);
  });

  it('clears the failure count on a successful login', async () => {
    harness = await createAccessHarness();
    await setupOperator(harness);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await login(harness, TEST_USERNAME, 'wrong-password')).statusCode).toBe(401);
    }
    expect((await login(harness, TEST_USERNAME, TEST_PASSWORD)).statusCode).toBe(200);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await login(harness, TEST_USERNAME, 'wrong-password')).statusCode).toBe(401);
    }
    expect((await login(harness, TEST_USERNAME, 'wrong-password')).statusCode).toBe(401);
  });

  it('counts parallel wrong logins before verifying so at most five reach the password check', async () => {
    let verifyCalls = 0;
    harness = await createAccessHarness({
      onVerify: () => {
        verifyCalls += 1;
      },
    });
    await setupOperator(harness);
    verifyCalls = 0;

    const responses = await Promise.all(
      Array.from({ length: 30 }, () => login(harness!, TEST_USERNAME, 'wrong-password')),
    );

    const unauthorized = responses.filter((response) => response.statusCode === 401);
    const throttled = responses.filter((response) => response.statusCode === 429);
    expect(verifyCalls).toBeLessThanOrEqual(5);
    expect(unauthorized).toHaveLength(5);
    expect(throttled).toHaveLength(25);
  });

  it('keys IPv6 throttle entries by their /64 prefix', async () => {
    harness = await createAccessHarness();
    await setupOperator(harness);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await login(harness, TEST_USERNAME, 'wrong-password', 'fc00:1:2:3::1')).statusCode).toBe(401);
    }
    expect((await login(harness, TEST_USERNAME, 'wrong-password', 'fc00:1:2:3:abcd::2')).statusCode).toBe(429);
    expect((await login(harness, TEST_USERNAME, 'wrong-password', 'fc00:1:2:4::1')).statusCode).toBe(401);
  });

  it('throttles per client address', async () => {
    harness = await createAccessHarness();
    await setupOperator(harness);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(harness, TEST_USERNAME, 'wrong-password', '192.168.1.10');
    }
    expect((await login(harness, TEST_USERNAME, 'wrong-password', '192.168.1.10')).statusCode).toBe(429);
    expect((await login(harness, TEST_USERNAME, TEST_PASSWORD, '192.168.1.11')).statusCode).toBe(200);
  });

  it('rejects a cross-origin POST carrying the session cookie with 403 csrf', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);

    const blocked = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: sessionCookie(sessionToken),
        origin: 'http://evil.example',
      },
    });

    expect(blocked.statusCode).toBe(403);
    expect(blocked.json<ErrorBody>().error.code).toBe('csrf');
    const stillSignedIn = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(stillSignedIn.statusCode).toBe(200);
  });

  it('extends sessions on use and writes last_seen_at at most once an hour', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);
    const id = sessionIdFor(sessionToken);

    expect((await readSession(harness, id))?.expiresAt.toISOString()).toBe('2026-01-15T00:00:00.000Z');

    harness.clock.advance(30 * 60 * 1000);
    const early = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(early.statusCode).toBe(200);
    expect(early.headers['set-cookie']).toBeUndefined();
    expect((await readSession(harness, id))?.lastSeenAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');

    harness.clock.advance(60 * 60 * 1000);
    const later = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(later.statusCode).toBe(200);
    const refreshed = later.headers['set-cookie'];
    const setCookie = Array.isArray(refreshed) ? refreshed.join('\n') : (refreshed ?? '');
    expect(setCookie).toContain(`gw_session=${sessionToken}`);
    expect(setCookie).toContain('Max-Age=1209600');
    const touched = await readSession(harness, id);
    expect(touched?.lastSeenAt.toISOString()).toBe('2026-01-01T01:30:00.000Z');
    expect(touched?.expiresAt.toISOString()).toBe('2026-01-15T01:30:00.000Z');

    // Past the original 14-day expiry but still inside the extended one.
    harness.clock.advance(14 * 24 * 60 * 60 * 1000 - 30 * 60 * 1000);
    const extended = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(extended.statusCode).toBe(200);

    harness.clock.advance(14 * 24 * 60 * 60 * 1000 + 1);
    const expired = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(expired.statusCode).toBe(401);
  });

  it('logs out, clears the cookie and ends the session', async () => {
    harness = await createAccessHarness();
    const { sessionToken } = await setupOperator(harness);

    const logout = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: sessionCookie(sessionToken),
        origin: SAME_ORIGIN,
      },
    });
    expect(logout.statusCode).toBe(204);
    expect(cookieFromSetCookie(logout.headers['set-cookie'])).toContain('gw_session=');

    const me = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(me.statusCode).toBe(401);
    expect(me.json<ErrorBody>().error.code).toBe('unauthenticated');

    const anonymous = await harness.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(anonymous.statusCode).toBe(401);
  });
});
