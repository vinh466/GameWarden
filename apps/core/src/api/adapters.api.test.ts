import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
    if (localDir) rmSync(localDir, { recursive: true, force: true });
    localDir = undefined;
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
});
