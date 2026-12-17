import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActivityListResponse } from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

describe('activity API', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  it('GET /activity filters by instance, is newest first and paginates strictly older with before', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const entry = await harness.core.activity.record({
        actor: 'operator',
        action: `test.action${index}`,
        instanceId: index < 4 ? 'fake-one' : 'other-one',
        result: 'ok',
        details: { index },
      });
      ids.push(entry.id);
    }

    const first = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/activity?instanceId=fake-one&limit=2',
      headers: sessionHeaders(sessionToken),
    });
    expect(first.statusCode).toBe(200);
    let rows = first.json<ActivityListResponse>().activity;
    expect(rows.map((row) => row.action)).toEqual(['test.action3', 'test.action2']);
    const oldestOnFirstPage = rows.at(-1);
    expect(oldestOnFirstPage?.id).toBe(ids[2]);

    const second = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/activity?instanceId=fake-one&before=${ids[2]}&limit=2`,
      headers: sessionHeaders(sessionToken),
    });
    expect(second.statusCode).toBe(200);
    rows = second.json<ActivityListResponse>().activity;
    expect(rows.map((row) => row.action)).toEqual(['test.action1', 'test.action0']);

    const all = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/activity?limit=2',
      headers: sessionHeaders(sessionToken),
    });
    expect(all.json<ActivityListResponse>().activity.map((row) => row.action)).toEqual([
      'test.action4',
      'test.action3',
    ]);
  });

  it('defaults limit to 50 and refuses limit above 200 with 400 invalid', async () => {
    for (let index = 0; index < 55; index += 1) {
      await harness.core.activity.record({
        actor: 'system',
        action: `bulk.action${index}`,
        result: 'ok',
      });
    }

    const defaulted = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/activity',
      headers: sessionHeaders(sessionToken),
    });
    expect(defaulted.statusCode).toBe(200);
    const rows = defaulted.json<ActivityListResponse>().activity;
    expect(rows).toHaveLength(50);
    expect(rows[0]?.action).toBe('bulk.action54');

    const tooMany = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/activity?limit=201',
      headers: sessionHeaders(sessionToken),
    });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json<ErrorBody>().error.code).toBe('invalid');
  });
});
