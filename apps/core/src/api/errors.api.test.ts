import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

import { buildServer } from './server.ts';
import { loadConfig } from '../config.ts';
import { AppError } from '../app/errors.ts';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: {
      issues?: { path: string; message: string }[];
    };
  };
}

const silentLogger: FastifyBaseLogger = {
  level: 'silent',
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  silent: () => undefined,
  child: () => silentLogger,
};

describe('error handling', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function makeApp(): FastifyInstance {
    app = buildServer({ config: loadConfig({}), logger: silentLogger, allowUnconfigured: true });
    return app;
  }

  it('maps AppError busy to 409 in the error shape', async () => {
    const server = makeApp();
    server.get('/api/v1/_test/busy', { config: { auth: 'public' } }, () => {
      throw new AppError('busy');
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/_test/busy' });

    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>()).toEqual({ error: { code: 'busy', message: 'busy' } });
  });

  it('includes AppError details when present', async () => {
    const server = makeApp();
    server.get('/api/v1/_test/busy-job', { config: { auth: 'public' } }, () => {
      throw new AppError('busy', 'An exclusive job is running', { jobId: 'job-1' });
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/_test/busy-job' });

    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>()).toEqual({
      error: { code: 'busy', message: 'An exclusive job is running', details: { jobId: 'job-1' } },
    });
  });

  it('maps zod body validation errors to 400 invalid with a dotted issue path', async () => {
    const server = makeApp();
    const bodySchema = z.object({
      profile: z.object({ age: z.number() }),
    });
    server
      .withTypeProvider<ZodTypeProvider>()
      .post('/api/v1/_test/validate', { config: { auth: 'public' }, schema: { body: bodySchema } }, () => ({
        ok: true,
      }));

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/_test/validate',
      payload: { profile: { age: 'old' } },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json<ErrorBody>();
    expect(body.error.code).toBe('invalid');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.details?.issues).toHaveLength(1);
    expect(body.error.details?.issues?.[0]?.path).toBe('profile.age');
    expect(typeof body.error.details?.issues?.[0]?.message).toBe('string');
  });

  it('answers unknown /api routes with 404 not-found in the error shape', async () => {
    const server = makeApp();

    const response = await server.inject({ method: 'GET', url: '/api/v1/nope' });

    expect(response.statusCode).toBe(404);
    const body = response.json<ErrorBody>();
    expect(body.error.code).toBe('not-found');
    expect(typeof body.error.message).toBe('string');
  });

  it('maps malformed JSON to 400 invalid without logging it as unhandled', async () => {
    const server = makeApp();
    server.post(
      '/api/v1/_test/echo',
      { config: { auth: 'public' }, schema: { body: z.object({ a: z.string() }) } },
      () => ({ ok: true }),
    );
    const errorSpy = vi.spyOn(silentLogger, 'error');

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/_test/echo',
      payload: '{"a":',
      headers: { 'content-type': 'application/json' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.code).toBe('invalid');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('maps a form-encoded body to 415 unsupported-media-type without logging it as unhandled', async () => {
    const server = makeApp();
    server.post(
      '/api/v1/_test/echo',
      { config: { auth: 'public' }, schema: { body: z.object({ a: z.string() }) } },
      () => ({ ok: true }),
    );
    const errorSpy = vi.spyOn(silentLogger, 'error');

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/_test/echo',
      payload: 'a=b',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });

    expect(response.statusCode).toBe(415);
    expect(response.json<ErrorBody>().error.code).toBe('unsupported-media-type');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('maps an oversize body to 413 payload-too-large without logging it as unhandled', async () => {
    const server = makeApp();
    server.post(
      '/api/v1/_test/small',
      {
        config: { auth: 'public' },
        bodyLimit: 100,
        schema: { body: z.object({ a: z.string() }) },
      },
      () => ({ ok: true }),
    );
    const errorSpy = vi.spyOn(silentLogger, 'error');

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/_test/small',
      payload: JSON.stringify({ a: 'x'.repeat(200) }),
      headers: { 'content-type': 'application/json' },
    });

    expect(response.statusCode).toBe(413);
    expect(response.json<ErrorBody>().error.code).toBe('payload-too-large');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('answers unexpected errors with 500 internal without the stack', async () => {
    const server = makeApp();
    server.get('/api/v1/_test/boom', { config: { auth: 'public' } }, () => {
      throw new Error('secret stack detail');
    });

    const response = await server.inject({ method: 'GET', url: '/api/v1/_test/boom' });

    expect(response.statusCode).toBe(500);
    const body = response.json<ErrorBody>();
    expect(body.error.code).toBe('internal');
    expect(typeof body.error.message).toBe('string');
    expect(response.body).not.toContain('secret stack detail');
  });
});
