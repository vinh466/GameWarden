import { describe, expect, it } from 'vitest';
import { FakeClock } from './fake-clock.ts';

describe('FakeClock', () => {
  it('advance runs due timers in time order and honours cancellation', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    const seen: string[] = [];
    const cancel = clock.setTimer(new Date('2026-01-01T00:00:01.000Z'), () => seen.push('cancelled'));
    cancel();
    clock.setTimer(new Date('2026-01-01T00:00:02.000Z'), () => seen.push('2s'));
    clock.setTimer(new Date('2026-01-01T00:00:01.000Z'), () => seen.push('1s'));

    clock.advance(1500);
    expect(seen).toEqual(['1s']);
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:01.500Z');

    clock.advance(500);
    expect(seen).toEqual(['1s', '2s']);
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:02.000Z');
  });
});
