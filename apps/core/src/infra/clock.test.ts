import { describe, expect, it, vi } from 'vitest';

import { MAX_TIMER_DELAY_MS, systemClock } from './clock.ts';

describe('systemClock', () => {
  it('never passes a delay above 2^31-1 ms to setTimeout', () => {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    try {
      const far = new Date(Date.now() + 100 * 24 * 60 * 60 * 1000);
      const cancel = systemClock.setTimer(far, () => undefined);
      const delay = spy.mock.calls[0]?.[1];
      expect(typeof delay).toBe('number');
      expect(delay).toBeLessThanOrEqual(MAX_TIMER_DELAY_MS);
      expect(delay).toBeGreaterThan(0);
      cancel();
    } finally {
      spy.mockRestore();
    }
  });
});
