import type { CoreEvent } from '@gamewarden/contracts';
import { CoreEventSchema } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import { registerSecret } from '../shared/redact.ts';
import { EventBus } from './events.ts';

const hello: CoreEvent = {
  type: 'hello',
  data: { coreId: 'main', version: '0', startedAt: '2026-01-01T00:00:00.000Z' },
};

describe('EventBus', () => {
  it('delivers to subscribers and unsubscribes', () => {
    const bus = new EventBus();
    const seen: CoreEvent[] = [];
    const off = bus.subscribe((event) => seen.push(event));
    bus.emit(hello);
    off();
    bus.emit(hello);
    expect(seen).toEqual([hello]);
  });

  it('a throwing subscriber is logged and does not break emit or others', () => {
    const errors: string[] = [];
    const bus = new EventBus({ warn: () => {}, error: (_fields, message) => errors.push(message) });
    const seen: CoreEvent[] = [];
    bus.subscribe(() => {
      throw new Error('boom');
    });
    bus.subscribe((event) => seen.push(event));
    expect(() => bus.emit(hello)).not.toThrow();
    expect(seen).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });

  it('redacts registered secret values from event payloads', () => {
    const secret = 'event-secret-4f8a';
    registerSecret(secret);
    const bus = new EventBus();
    const seen: CoreEvent[] = [];
    bus.subscribe((event) => seen.push(event));
    bus.emit({
      type: 'activity.created',
      data: {
        id: 'a1',
        at: '2026-01-01T00:00:00.000Z',
        actor: 'operator',
        action: 'instance.console',
        instanceId: 'pal-one',
        jobId: null,
        result: 'ok',
        details: { line: `say ${secret}` },
      },
    });
    expect(JSON.stringify(seen)).not.toContain(secret);
    expect(JSON.stringify(seen)).toContain('say ••••');
  });

  it('event schemas accept the payloads of the API page', () => {
    expect(CoreEventSchema.parse(hello)).toEqual(hello);
    expect(
      CoreEventSchema.parse({
        type: 'job.log',
        data: { jobId: 'j', seq: 1, at: '2026-01-01T00:00:00.000Z', line: 'x' },
      }),
    ).toBeDefined();
    expect(() => CoreEventSchema.parse({ type: 'nope', data: {} })).toThrow();
  });
});
