import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { settle } from '../../test/app-harness.ts';

let harness: ApiHarness;
beforeEach(async () => {
  harness = await createApiHarness();
});
afterEach(async () => {
  await harness.close();
});

describe('Core.start', () => {
  it('starts the console: a container that starts afterwards is followed', async () => {
    await harness.core.start();
    const spec = {
      image: 'fake',
      env: {},
      ports: [],
      volumes: [],
      memoryLimitBytes: null,
      stopTimeoutSec: 10,
      labels: {},
    };
    await harness.runtime.ensure('late-one', spec);
    await harness.runtime.start('late-one');
    for (let i = 0; i < 6; i += 1) await settle();
    harness.runtime.pushLog('late-one', 'hello');
    for (let i = 0; i < 6; i += 1) await settle();
    const lines: string[] = [];
    harness.core.console.subscribe('late-one', undefined, (m) => {
      if (m.type === 'line') lines.push(m.entry.text);
    });
    for (let i = 0; i < 6; i += 1) await settle();
    expect(lines).toEqual(['hello']);
  });
});
