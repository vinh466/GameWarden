import { describe, expect, it } from 'vitest';

import { InstanceQueues, type QueuedJob } from './queue.ts';

function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const job = (jobId: string, run: () => Promise<void>): QueuedJob => ({ jobId, kind: 'start', run });

describe('InstanceQueues', () => {
  it('coalesces converge: three while one runs run exactly one more', async () => {
    const queues = new InstanceQueues();
    const first = gate();
    let runs = 0;
    queues.setConvergeHandler(async () => {
      runs += 1;
      if (runs === 1) await first.promise;
    });
    queues.enqueueConverge('a');
    queues.enqueueConverge('a');
    queues.enqueueConverge('a');
    queues.enqueueConverge('a');
    expect(queues.snapshot()).toEqual([
      { instanceId: 'a', running: { type: 'converge' }, waiting: [{ type: 'converge' }] },
    ]);
    first.open();
    await queues.idle();
    expect(runs).toBe(2);
    expect(queues.snapshot()).toEqual([]);
  });

  it('runs jobs in enqueue order, one at a time', async () => {
    const queues = new InstanceQueues();
    const order: string[] = [];
    const g1 = gate();
    let active = 0;
    let maxActive = 0;
    const make = (id: string, wait?: Promise<void>): QueuedJob =>
      job(id, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push(`start ${id}`);
        await wait;
        order.push(`end ${id}`);
        active -= 1;
      });
    queues.enqueueJob('a', make('j1', g1.promise));
    queues.enqueueJob('a', make('j2'));
    queues.enqueueJob('a', make('j3'));
    await Promise.resolve();
    expect(order).toEqual(['start j1']);
    g1.open();
    await queues.idle();
    expect(order).toEqual(['start j1', 'end j1', 'start j2', 'end j2', 'start j3', 'end j3']);
    expect(maxActive).toBe(1);
  });

  it('runs two instances concurrently', async () => {
    const queues = new InstanceQueues();
    const gA = gate();
    const started: string[] = [];
    queues.enqueueJob(
      'a',
      job('ja', async () => {
        started.push('a');
        await gA.promise;
      }),
    );
    queues.enqueueJob(
      'b',
      job('jb', () => {
        started.push('b');
        return Promise.resolve();
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['a', 'b']);
    gA.open();
    await queues.idle();
  });

  it('a throwing item is logged and does not block the next', async () => {
    const errors: string[] = [];
    const queues = new InstanceQueues({ warn: () => {}, error: (_f, message) => errors.push(message) });
    const ran: string[] = [];
    queues.enqueueJob(
      'a',
      job('j1', () => Promise.reject(new Error('boom'))),
    );
    queues.enqueueJob(
      'a',
      job('j2', () => {
        ran.push('j2');
        return Promise.resolve();
      }),
    );
    queues.setConvergeHandler(() => Promise.reject(new Error('converge boom')));
    queues.enqueueConverge('a');
    queues.enqueueJob(
      'a',
      job('j3', () => {
        ran.push('j3');
        return Promise.resolve();
      }),
    );
    await queues.idle();
    expect(ran).toEqual(['j2', 'j3']);
    expect(errors).toHaveLength(2);
  });

  it('cancelQueued drops waiting items but not the running one', async () => {
    const queues = new InstanceQueues();
    const g = gate();
    const ran: string[] = [];
    queues.setConvergeHandler(() => {
      ran.push('converge');
      return Promise.resolve();
    });
    queues.enqueueJob(
      'a',
      job('j1', async () => {
        ran.push('j1');
        await g.promise;
      }),
    );
    queues.enqueueJob(
      'a',
      job('j2', () => {
        ran.push('j2');
        return Promise.resolve();
      }),
    );
    queues.enqueueConverge('a');
    const dropped = queues.cancelQueued('a');
    expect(dropped.map((item) => item.jobId)).toEqual(['j2']);
    expect(queues.cancelQueued('unknown')).toEqual([]);
    g.open();
    await queues.idle();
    expect(ran).toEqual(['j1']);
  });

  it('a job enqueued after the queue went idle still runs', async () => {
    const queues = new InstanceQueues();
    queues.enqueueJob(
      'a',
      job('j1', () => Promise.resolve()),
    );
    await queues.idle();
    let ran = false;
    queues.enqueueJob(
      'a',
      job('j2', () => {
        ran = true;
        return Promise.resolve();
      }),
    );
    await queues.idle();
    expect(ran).toBe(true);
  });

  it('never runs two items at once on one instance, even when an item enqueues synchronously', async () => {
    const queues = new InstanceQueues();
    let active = 0;
    let maxActive = 0;
    const track = async (body: () => void): Promise<void> => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      body();
      await Promise.resolve();
      await Promise.resolve();
      active -= 1;
    };
    queues.setConvergeHandler(() =>
      track(() =>
        queues.enqueueJob(
          'a',
          job('j3', () => track(() => {})),
        ),
      ),
    );
    queues.enqueueJob(
      'a',
      job('j1', () => track(() => queues.enqueueConverge('a'))),
    );
    expect(queues.snapshot()[0]?.running).toEqual({ type: 'job', jobId: 'j1', kind: 'start' });
    await queues.idle();
    expect(maxActive).toBe(1);
    expect(queues.snapshot()).toEqual([]);
  });

  it('a converge is added again once the waiting one has started running', async () => {
    const queues = new InstanceQueues();
    const g = gate();
    let runs = 0;
    queues.setConvergeHandler(async () => {
      runs += 1;
      if (runs <= 2) await g.promise;
    });
    queues.enqueueConverge('a');
    queues.enqueueConverge('a');
    g.open();
    await queues.idle();
    expect(runs).toBe(2);
    queues.enqueueConverge('a');
    await queues.idle();
    expect(runs).toBe(3);
  });

  it('close() drops waiting items, lets the running one finish and refuses new ones', async () => {
    const queues = new InstanceQueues();
    const first = gate();
    const ran: string[] = [];
    queues.enqueueJob(
      'a',
      job('one', async () => {
        await first.promise;
        ran.push('one');
      }),
    );
    queues.enqueueJob(
      'a',
      job('two', () => Promise.resolve(void ran.push('two'))),
    );
    queues.close();
    queues.enqueueJob(
      'a',
      job('three', () => Promise.resolve(void ran.push('three'))),
    );
    queues.enqueueConverge('b');
    first.open();
    await queues.idle();
    expect(ran).toEqual(['one']);
    expect(queues.snapshot()).toEqual([]);
  });
});
