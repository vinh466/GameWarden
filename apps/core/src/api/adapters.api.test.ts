import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdapterDetailResponse, AdapterListResponse } from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { sessionCookie, setupOperator, type ErrorBody } from '../../test/access-harness.ts';

describe('adapters API', () => {
  let harness: ApiHarness | undefined;
  let localDir: string | undefined;
  let tempRoot: string | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
    if (localDir) rmSync(localDir, { recursive: true, force: true });
    localDir = undefined;
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = undefined;
  });

  it('lists loaded adapters with source and validity and returns a manifest detail', async () => {
    harness = await createApiHarness();
    const { sessionToken } = await setupOperator(harness);

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters',
      headers: sessionHeaders(sessionToken),
    });
    expect(list.statusCode).toBe(200);
    const { adapters } = list.json<AdapterListResponse>();
    expect(adapters).toContainEqual({
      id: 'fake-game',
      name: 'Fake game',
      supportLevel: 'L1',
      source: 'builtin',
      valid: true,
      errors: [],
    });
    expect(adapters).toContainEqual(expect.objectContaining({ id: 'palworld', source: 'builtin', valid: true }));

    const detail = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters/fake-game',
      headers: sessionHeaders(sessionToken),
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<AdapterDetailResponse>();
    expect(body.adapter).toMatchObject({
      id: 'fake-game',
      supportLevel: 'L1',
      source: 'builtin',
      valid: true,
      errors: [],
      manifest: { id: 'fake-game', console: { stdin: true } },
    });

    const missing = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters/nope',
      headers: sessionHeaders(sessionToken),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error.code).toBe('not-found');
  });

  it('includes an invalid local adapter file in the list with its issues', async () => {
    localDir = mkdtempSync(path.join(tmpdir(), 'gw-test-local-adapters-'));
    writeFileSync(
      path.join(localDir, 'broken.json'),
      JSON.stringify({ schemaVersion: 2, id: 'broken', name: 'Broken', supportLevel: 'L1' }),
    );
    harness = await createApiHarness({ localAdaptersDir: localDir });
    const { sessionToken } = await setupOperator(harness);

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters',
      headers: sessionHeaders(sessionToken),
    });
    expect(list.statusCode).toBe(200);
    const { adapters } = list.json<AdapterListResponse>();
    const broken = adapters.find((adapter) => adapter.id === 'broken');
    expect(broken).toMatchObject({ id: 'broken', source: 'local', valid: false });
    expect(broken?.errors.length).toBeGreaterThan(0);
    const issue = broken?.errors[0];
    expect(typeof issue?.path).toBe('string');
    expect(typeof issue?.message).toBe('string');
    expect(adapters.find((adapter) => adapter.id === 'fake-game')?.valid).toBe(true);

    const detail = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters/broken',
      headers: { cookie: sessionCookie(sessionToken) },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<AdapterDetailResponse>();
    expect(body.adapter).toMatchObject({ id: 'broken', valid: false, manifest: null });
    expect(body.adapter.errors.length).toBeGreaterThan(0);
  });

  it('reports two broken built-ins and one broken local file with their expected ids and sources', async () => {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'gw-test-broken-adapters-'));
    const builtinDir = path.join(tempRoot, 'builtin');
    const localDir = path.join(tempRoot, 'local');
    mkdirSync(path.join(builtinDir, 'alpha'), { recursive: true });
    mkdirSync(path.join(builtinDir, 'beta'), { recursive: true });
    mkdirSync(localDir, { recursive: true });
    writeFileSync(path.join(builtinDir, 'alpha', 'adapter.json'), '{ not json');
    writeFileSync(
      path.join(builtinDir, 'beta', 'adapter.json'),
      JSON.stringify({
        schemaVersion: 2,
        id: 'beta',
        name: 'Beta',
        supportLevel: 'L1',
        image: { repository: 'example/beta', version: '1.0.0' },
        ports: [{ name: 'game', container: 8211, protocol: 'sctp', default: 8211, publish: true }],
        volumes: [{ name: 'data', mountPath: '/data', purpose: 'data' }],
        settings: [],
        secrets: [],
        stop: { timeoutSeconds: 10 },
        readiness: { timeoutSeconds: 60 },
        console: { stdin: false },
      }),
    );
    writeFileSync(path.join(localDir, 'gamma.json'), '{ not json');
    harness = await createApiHarness({ builtinAdaptersDir: builtinDir, localAdaptersDir: localDir });
    const { sessionToken } = await setupOperator(harness);

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/adapters',
      headers: sessionHeaders(sessionToken),
    });
    expect(list.statusCode).toBe(200);
    const { adapters } = list.json<AdapterListResponse>();
    expect(adapters).toContainEqual(expect.objectContaining({ id: 'alpha', source: 'builtin', valid: false }));
    expect(adapters).toContainEqual(expect.objectContaining({ id: 'beta', source: 'builtin', valid: false }));
    expect(adapters).toContainEqual(expect.objectContaining({ id: 'gamma', source: 'local', valid: false }));
    expect(adapters.some((adapter) => adapter.id === 'adapter')).toBe(false);

    for (const [id, source] of [
      ['alpha', 'builtin'],
      ['beta', 'builtin'],
      ['gamma', 'local'],
    ] as const) {
      const detail = await harness.app.inject({
        method: 'GET',
        url: `/api/v1/adapters/${id}`,
        headers: sessionHeaders(sessionToken),
      });
      expect(detail.statusCode, id).toBe(200);
      const body = detail.json<AdapterDetailResponse>();
      expect(body.adapter).toMatchObject({ id, source, valid: false, manifest: null });
      expect(body.adapter.errors.length, id).toBeGreaterThan(0);
    }
  });
});
