import { describe, expect, it } from 'vitest';

import { AsyncLock } from './locks.ts';

describe('AsyncLock', () => {
  it('grants one holder at a time, in order', async () => {
    const lock = new AsyncLock();
    const order: string[] = [];
    const releaseA = await lock.acquire(new AbortController().signal);
    const b = lock.acquire(new AbortController().signal).then((release) => {
      order.push('b');
      return release;
    });
    const c = lock.acquire(new AbortController().signal).then((release) => {
      order.push('c');
      return release;
    });
    await Promise.resolve();
    expect(order).toEqual([]);
    releaseA();
    (await b)();
    (await c)();
    expect(order).toEqual(['b', 'c']);
  });

  it('release is idempotent', async () => {
    const lock = new AsyncLock();
    const release = await lock.acquire();
    const next = lock.acquire();
    release();
    release();
    const second = await next;
    let third = false;
    void lock.acquire().then(() => {
      third = true;
    });
    await Promise.resolve();
    expect(third).toBe(false);
    second();
  });

  it('an aborted waiter leaves the line and rejects', async () => {
    const lock = new AsyncLock();
    const release = await lock.acquire();
    const controller = new AbortController();
    const waiting = lock.acquire(controller.signal);
    const after = lock.acquire();
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    release();
    (await after)();
  });

  it('rejects at once with an aborted signal', async () => {
    const lock = new AsyncLock();
    await expect(lock.acquire(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  });
});
