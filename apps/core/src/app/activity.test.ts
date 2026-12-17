import type { CoreEvent } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import { FakeClock } from '../../test/fake-clock.ts';
import { MemoryActivityStore } from '../../test/memory-stores.ts';
import { registerSecret } from '../shared/redact.ts';
import { ActivityLog } from './activity.ts';
import { EventBus } from './events.ts';

describe('ActivityLog', () => {
  it('stores a row with the clock time, emits activity.created and redacts details', async () => {
    registerSecret('hunter2-secret');
    const store = new MemoryActivityStore();
    const events = new EventBus();
    const seen: CoreEvent[] = [];
    events.subscribe((event) => seen.push(event));
    const log = new ActivityLog({
      store,
      events,
      clock: new FakeClock(new Date('2026-01-02T03:04:05.000Z')),
      newId: () => 'a1',
    });

    await log.record({
      actor: 'operator',
      action: 'instance.console',
      instanceId: 'valheim',
      result: 'ok',
      details: { line: 'say hunter2-secret', password: 'x' },
    });

    expect(store.entries[0]).toMatchObject({
      id: 'a1',
      at: new Date('2026-01-02T03:04:05.000Z'),
      instanceId: 'valheim',
      jobId: null,
      details: { line: 'say ••••', password: '••••' },
    });
    expect(seen).toEqual([
      {
        type: 'activity.created',
        data: expect.objectContaining({ id: 'a1', at: '2026-01-02T03:04:05.000Z' }) as unknown,
      },
    ]);
  });
});
