import { afterEach, describe, expect, it } from 'vitest';

import {
  TEST_PASSWORD,
  TEST_USERNAME,
  cookieFromSetCookie,
  cookieValueFromSetCookie,
  createAccessHarness,
  initializeAndReadSetupToken,
  operatorCount,
  passwordMatches,
  readOperator,
  readSetting,
  sessionCount,
  type AccessHarness,
  type ErrorBody,
} from '../../test/access-harness.ts';

describe('first-run setup API', () => {
  let harness: AccessHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it('GET /setup reports needed and the setup token is logged and hashed in settings', async () => {
    harness = await createAccessHarness();
    const token = await initializeAndReadSetupToken(harness);

    expect(token).toMatch(/^[A-Za-z0-9]{24}$/);
    const response = await harness.app.inject({ method: 'GET', url: '/api/v1/setup' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ needed: true });

    const stored = await readSetting(harness, 'setup_token');
    expect(stored).toBeDefined();
    expect(stored).not.toBe(token);
    expect(stored?.startsWith('scrypt$')).toBe(true);
  });

  it('rejects a wrong setup token with 401 unauthenticated', async () => {
    harness = await createAccessHarness();
    await initializeAndReadSetupToken(harness);

    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      payload: { token: 'wrong-token', username: TEST_USERNAME, password: TEST_PASSWORD },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json<ErrorBody>().error.code).toBe('unauthenticated');
    expect((await harness.app.inject({ method: 'GET', url: '/api/v1/setup' })).json()).toEqual({
      needed: true,
    });
  });

  it('creates the Operator, signs in and refuses the same token again with 409 setup-done', async () => {
    harness = await createAccessHarness();
    const token = await initializeAndReadSetupToken(harness);

    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      payload: { token, username: TEST_USERNAME, password: TEST_PASSWORD },
    });

    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({ username: TEST_USERNAME });
    const setCookie = cookieFromSetCookie(created.headers['set-cookie']);
    expect(setCookie).toContain('gw_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(await readSetting(harness, 'setup_token')).toBeUndefined();

    const operator = await readOperator(harness);
    expect(operator?.username).toBe(TEST_USERNAME);
    expect(operator?.passwordHash.startsWith('scrypt$')).toBe(true);
    expect(await passwordMatches(TEST_PASSWORD, operator?.passwordHash ?? '')).toBe(true);

    const cookie = cookieValueFromSetCookie(created.headers['set-cookie']);
    const me = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ kind: 'operator', username: TEST_USERNAME });

    expect((await harness.app.inject({ method: 'GET', url: '/api/v1/setup' })).json()).toEqual({
      needed: false,
    });

    const again = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      payload: { token, username: 'second-operator', password: 'another-long-password' },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error.code).toBe('setup-done');
  });

  it('serializes parallel setup attempts so exactly one creates the Operator', async () => {
    harness = await createAccessHarness();
    const token = await initializeAndReadSetupToken(harness);

    const responses = await Promise.all(
      [0, 1, 2].map((index) =>
        harness!.app.inject({
          method: 'POST',
          url: '/api/v1/setup',
          payload: {
            token,
            username: index === 0 ? TEST_USERNAME : `operator-${index}`,
            password: TEST_PASSWORD,
          },
        }),
      ),
    );

    const statuses = responses.map((response) => response.statusCode).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409, 409]);
    for (const response of responses.filter((candidate) => candidate.statusCode !== 200)) {
      expect(response.json<ErrorBody>().error.code).toBe('setup-done');
    }
    expect(await operatorCount(harness)).toBe(1);
    expect(await sessionCount(harness)).toBe(1);
    expect((await harness.app.inject({ method: 'GET', url: '/api/v1/setup' })).json()).toEqual({
      needed: false,
    });
  });

  it('validates username and password lengths with 400 invalid', async () => {
    harness = await createAccessHarness();
    const token = await initializeAndReadSetupToken(harness);

    const shortUsername = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      payload: { token, username: 'ab', password: TEST_PASSWORD },
    });
    expect(shortUsername.statusCode).toBe(400);
    expect(shortUsername.json<ErrorBody>().error.code).toBe('invalid');

    const shortPassword = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/setup',
      payload: { token, username: TEST_USERNAME, password: 'short' },
    });
    expect(shortPassword.statusCode).toBe(400);
    expect(shortPassword.json<ErrorBody>().error.code).toBe('invalid');
  });
});
