import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, settle, type Harness } from '../../test/app-harness.ts';
import { restartAnnouncements } from './announce.ts';
import { queueJob } from './context.ts';
import { restartPlan } from './jobs/restart.ts';

let h: Harness;

const COMMANDS = {
  updateCheck: ['gw-update-check'],
  players: ['gw-players'],
  announce: ['gw-announce'],
};

beforeEach(async () => {
  h = await createHarness();
  const base = h.ctx.adapters.get('fake-game');
  if (!base) throw new Error('fake-game adapter missing');
  const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
  entries.push(['fake-game', { ...base, commands: COMMANDS, schedules: { restart: { recommendedTime: '05:00' } } }]);
  h.ctx.adapters = new Map(entries);
});

afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

async function runningInstance(): Promise<AdapterManifest> {
  await h.commands.create({ name: 'plain-one', adapterId: 'fake-game', startAfterInstall: true }, 'operator');
  await h.drive();
  const adapter = h.ctx.adapters.get('fake-game');
  if (!adapter) throw new Error('fake-game adapter missing');
  return adapter;
}

interface Observed {
  execs: Array<{ argv: string[]; at: Date }>;
  stops: Date[];
  starts: Date[];
}

function observe(): Observed {
  const observed: Observed = { execs: [], stops: [], starts: [] };
  const exec = h.runtime.exec.bind(h.runtime);
  const stop = h.runtime.stop.bind(h.runtime);
  const start = h.runtime.start.bind(h.runtime);
  h.runtime.exec = (id, argv, opts) => {
    observed.execs.push({ argv: [...argv], at: h.clock.now() });
    return exec(id, argv, opts);
  };
  h.runtime.stop = (id, timeoutSec) => {
    observed.stops.push(h.clock.now());
    return stop(id, timeoutSec);
  };
  h.runtime.start = (id) => {
    observed.starts.push(h.clock.now());
    return start(id);
  };
  return observed;
}

const announceMessages = (observed: Observed): string[] =>
  observed.execs.filter((entry) => entry.argv[0] === 'gw-announce').map((entry) => entry.argv.slice(1).join(' '));

describe('announced restart', () => {
  it('players 3 → announcements at T−10, T−5, T−1 and T, then stop and start', async () => {
    const adapter = await runningInstance();
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '3\n', stderr: '' });
    const observed = observe();
    h.runtime.calls.length = 0;
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    const startAt = h.clock.now();
    await h.drive();
    const stored = await h.ctx.jobs.get(job.id);
    expect(stored).toMatchObject({ state: 'succeeded', kind: 'restart' });
    expect(stored?.step).toBe('wait-healthy');

    const announcements = observed.execs.filter((entry) => entry.argv[0] === 'gw-announce');
    expect(announcements).toHaveLength(4);
    const offsets = announcements.map((entry) => entry.at.getTime() - startAt.getTime());
    expect(offsets).toEqual([0, 5 * 60_000, 9 * 60_000, 10 * 60_000]);
    expect(announceMessages(observed)).toEqual(restartAnnouncements(10 * 60_000));
    expect(announceMessages(observed)[0]).toContain('Server restarts in 10 min.');
    expect(announceMessages(observed)[0]).toContain('Máy chủ sẽ khởi động lại sau 10 phút.');
    expect(announceMessages(observed)[3]).toContain('Server restarting now.');
    expect(announceMessages(observed)[3]).toContain('Máy chủ đang khởi động lại ngay bây giờ.');
    for (const message of announceMessages(observed)) {
      expect(Array.from(message).length).toBeLessThanOrEqual(200);
    }
    expect(observed.stops[0]?.getTime()).toBe(startAt.getTime() + 10 * 60_000);
    expect(observed.starts[0]?.getTime()).toBeGreaterThanOrEqual(observed.stops[0]?.getTime() ?? 0);
  });

  it('players 0 → no announcement, restart at once', async () => {
    const adapter = await runningInstance();
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '0\n', stderr: '' });
    const observed = observe();
    h.runtime.calls.length = 0;
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    const startAt = h.clock.now();
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded' });
    expect(announceMessages(observed)).toEqual([]);
    expect(observed.stops).toHaveLength(1);
    expect(observed.stops[0]?.getTime()).toBe(startAt.getTime());
  });

  it('players command failing → countdown runs anyway (unknown players)', async () => {
    const adapter = await runningInstance();
    h.ctx.announceWindowMs = 60_000;
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 1, stdout: '', stderr: 'api down\n' });
    const observed = observe();
    h.runtime.calls.length = 0;
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded' });
    expect(announceMessages(observed)).toEqual(restartAnnouncements(60_000));
    expect(announceMessages(observed)).toHaveLength(2);
    expect(observed.stops).toHaveLength(1);
  });

  it('a failed announce is logged and never fails the job', async () => {
    const adapter = await runningInstance();
    h.ctx.announceWindowMs = 60_000;
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '2\n', stderr: '' });
    const exec = h.runtime.exec.bind(h.runtime);
    h.runtime.exec = (id, argv, opts) => {
      if (argv[0] === 'gw-announce') return Promise.resolve({ exitCode: 1, stdout: '', stderr: 'announce broke' });
      return exec(id, argv, opts);
    };
    const observed = observe();
    h.runtime.calls.length = 0;
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    await h.drive();
    const stored = await h.ctx.jobs.get(job.id);
    expect(stored).toMatchObject({ state: 'succeeded' });
    expect(stored?.log.map((entry) => entry.line).join('\n')).toContain('announce command exited with code 1');
    expect(observed.stops).toHaveLength(1);
  });

  it('restart can be cancelled while in announce: nothing is stopped and the job ends cancelled', async () => {
    const adapter = await runningInstance();
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '3\n', stderr: '' });
    const observed = observe();
    h.runtime.calls.length = 0;
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    await h.elapse(60);
    await settle();
    expect((await h.ctx.jobs.get(job.id))?.step).toBe('announce');
    await h.commands.cancelJob(job.id);
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'cancelled' });
    expect(observed.stops).toEqual([]);
    expect(observed.starts).toEqual([]);
  });

  it('restart cannot be cancelled once it left announce (409 not-cancellable)', async () => {
    const adapter = await runningInstance();
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '0\n', stderr: '' });
    h.runtime.setStopBehaviour('plain-one', { hang: true });
    const job = await queueJob(
      h.ctx,
      'plain-one',
      'restart',
      'scheduler',
      restartPlan(h.ctx, 'plain-one', adapter, { announce: true }),
    );
    for (let i = 0; i < 10; i += 1) await settle();
    expect((await h.ctx.jobs.get(job.id))?.step).toBe('stop');
    await expect(h.commands.cancelJob(job.id)).rejects.toMatchObject({ code: 'not-cancellable' });
    await h.drive();
    expect((await h.ctx.jobs.get(job.id))?.state).toBe('succeeded');
  });

  it('a manual restart does not announce', async () => {
    await runningInstance();
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '3\n', stderr: '' });
    const observed = observe();
    h.runtime.calls.length = 0;
    const { jobId } = await h.commands.restart('plain-one', 'operator');
    await h.drive();
    expect(await h.ctx.jobs.get(jobId)).toMatchObject({ state: 'succeeded', kind: 'restart' });
    expect(announceMessages(observed)).toEqual([]);
    expect(observed.execs.filter((entry) => entry.argv[0] === 'gw-players')).toEqual([]);
    expect(observed.stops).toHaveLength(1);
  });
});
