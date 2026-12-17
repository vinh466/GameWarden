import { afterEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

import { buildServer } from './server.ts';
import { loadConfig, type Config } from '../config.ts';

function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ GW_LOG_LEVEL: 'error', ...env });
}

describe('health API', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('GET /api/v1/health returns 200 with version, revision and core id', async () => {
    app = buildServer({
      config: testConfig({ GW_VERSION: '1.2.3', GW_REVISION: 'abc1234', GW_CORE_ID: 'test-core' }),
      allowUnconfigured: true,
    });

    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      version: '1.2.3',
      revision: 'abc1234',
      coreId: 'test-core',
    });
  });

  it('refuses to build production without access, core, catalog, logRing and doctor', () => {
    expect(() => buildServer({ config: testConfig() })).toThrow(/requires access, core, catalog, logRing, doctor/);
  });

  it('GET /api/v1/openapi.json serves the generated OpenAPI 3.1 document', async () => {
    app = buildServer({ config: testConfig({ GW_VERSION: '1.2.3' }), allowUnconfigured: true });

    const response = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });

    expect(response.statusCode).toBe(200);
    const document = response.json<{
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, unknown>;
    }>();
    expect(document.openapi).toBe('3.1.0');
    expect(document.info).toEqual({ title: 'GameWarden Core', version: '1.2.3' });
    expect(document.paths).toHaveProperty('/api/v1/health');
  });

  it('GET / serves the not-built one-line page when the panel is absent', async () => {
    app = buildServer({
      config: testConfig(),
      allowUnconfigured: true,
      panelDist: join(tmpdir(), 'gw-test-panel-not-built'),
    });

    const response = await app.inject({ method: 'GET', url: '/' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('GameWarden Core is running; the panel is not built.');
  });
});
