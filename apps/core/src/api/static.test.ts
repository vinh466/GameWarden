import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { registerStatic } from './static.ts';

interface ErrorBody {
  error: {
    code: string;
    message: string;
  };
}

describe('static panel serving', () => {
  let app: FastifyInstance | undefined;
  let distDir: string | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (distDir !== undefined) {
      rmSync(distDir, { recursive: true, force: true });
      distDir = undefined;
    }
  });

  function makeServer(): FastifyInstance {
    distDir = mkdtempSync(join(tmpdir(), 'gw-test-panel-dist-'));
    mkdirSync(join(distDir, 'assets'));
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>GameWarden</title><div id="root"></div>');
    writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log("panel");');
    app = Fastify();
    registerStatic(app, distDir);
    return app;
  }

  it('serves index.html for a client-side route such as /jobs', async () => {
    const server = makeServer();

    const response = await server.inject({ method: 'GET', url: '/jobs' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('<div id="root"></div>');
  });

  it('serves a built asset and answers a missing asset with 404, not index.html', async () => {
    const server = makeServer();

    const asset = await server.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toContain('console.log("panel")');

    const missing = await server.inject({ method: 'GET', url: '/assets/missing.js' });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).not.toContain('<div id="root"></div>');
  });

  it('answers an unknown API route with 404 JSON, not index.html', async () => {
    const server = makeServer();

    const response = await server.inject({ method: 'GET', url: '/api/v1/nope' });

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json<ErrorBody>().error.code).toBe('not-found');
  });

  it('answers /.well-known/* with 404, not index.html', async () => {
    const server = makeServer();

    for (const url of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-authorization-server',
      '/.well-known/openid-configuration',
    ]) {
      const response = await server.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(404);
      expect(response.body, url).not.toContain('<div id="root"></div>');
    }
  });

  it('caches hashed assets immutably and keeps HTML revalidating with an ETag', async () => {
    const server = makeServer();

    const asset = await server.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(asset.headers.etag).toBeTruthy();

    for (const url of ['/', '/jobs']) {
      const page = await server.inject({ method: 'GET', url });
      expect(page.statusCode, url).toBe(200);
      expect(page.headers['cache-control'], url).toBe('public, max-age=0');
      expect(page.headers.etag, url).toBeTruthy();
    }
  });
});
