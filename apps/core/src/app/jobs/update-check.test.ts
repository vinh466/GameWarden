import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, settle, type Harness } from '../../../test/app-harness.ts';
import { queueUpdateCheck } from './update-check.ts';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
  const base = h.ctx.adapters.get('fake-game');
  if (!base) throw new Error('fake-game adapter missing');
  const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
  entries.push(['fake-game', { ...base, commands: { updateCheck: ['gw-update-check'] } }]);
  h.ctx.adapters = new Map(entries);
});

afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

async function runningInstance(): Promise<void> {
  await h.commands.create({ name: 'plain-one', adapterId: 'fake-game', startAfterInstall: true }, 'operator');
  await h.drive();
}

const instanceOf = async () => {
  const instance = await h.ctx.instances.get('plain-one');
  if (!instance) throw new Error('instance missing');
  return instance;
};

const EXIT_10 = { exitCode: 10, stdout: '{"installed":"1","available":"2"}\n', stderr: '' };
const EXIT_0 = { exitCode: 0, stdout: '{"installed":"2","available":"2"}\n', stderr: '' };

describe('update-check job', () => {
  it('exit 10 → activity with both ids, restart queued behind it, and the restart stores the new build id', async () => {
    await runningInstance();
    let calls = 0;
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_10);
    const originalExec = h.runtime.exec.bind(h.runtime);
    h.runtime.exec = (id, argv, opts) => {
      if (argv[0] === 'gw-update-check') {
        calls += 1;
        if (calls > 1) return Promise.resolve(EXIT_0);
      }
      return originalExec(id, argv, opts);
    };

    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();

    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded', kind: 'update-check' });
    const restarts = await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' });
    expect(restarts).toHaveLength(1);
    expect(restarts[0]).toMatchObject({ actor: 'scheduler', state: 'succeeded' });
    const rows = await h.activityRows();
    const available = rows.find((row) => row.action === 'instance.update-available');
    expect(available).toMatchObject({
      actor: 'scheduler',
      result: 'ok',
      details: { installedBuildId: '1', availableBuildId: '2' },
    });
    const after = await instanceOf();
    expect(after.availableBuildId).toBe('2');
    expect(after.buildId).toBe('2');
    expect(after.state).toBe('running');
    expect(calls).toBe(2);
    const restart = await h.ctx.jobs.get(restarts[0]?.id ?? '');
    expect(restart?.step).toBe('build-id');
  });

  it('exit 0 → stores build_id and queues no restart', async () => {
    await runningInstance();
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_0);
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded' });
    expect((await instanceOf()).buildId).toBe('2');
    expect(await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    expect((await h.activityRows()).some((row) => row.action === 'instance.update-available')).toBe(false);
  });

  it('exit 1 → failed with stderr and no restart', async () => {
    await runningInstance();
    h.runtime.execResult('plain-one', ['gw-update-check'], {
      exitCode: 1,
      stdout: '',
      stderr: 'gw-update-check: SteamCMD failed or ran over 180 s\n',
    });
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'operator');
    await h.drive();
    const stored = await h.ctx.jobs.get(job.id);
    expect(stored).toMatchObject({ state: 'failed', errorCode: 'update-check-failed' });
    expect(stored?.errorMessage).toContain('SteamCMD failed or ran over 180 s');
    expect(await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    expect((await h.activityRows()).some((row) => row.action === 'job.failed')).toBe(true);
  });

  it('a later exit 10 for the same available id writes instance.update-failed and queues no restart', async () => {
    await runningInstance();
    await h.ctx.instances.update('plain-one', { availableBuildId: '2' });
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_10);
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded' });
    expect(await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    const failed = (await h.activityRows()).find((row) => row.action === 'instance.update-failed');
    expect(failed).toMatchObject({
      actor: 'scheduler',
      result: 'failed',
      details: { installedBuildId: '1', availableBuildId: '2' },
    });
  });

  it('a changed available id restarts again', async () => {
    await runningInstance();
    await h.ctx.instances.update('plain-one', { availableBuildId: '2' });
    h.runtime.execResult('plain-one', ['gw-update-check'], {
      exitCode: 10,
      stdout: '{"installed":"1","available":"3"}\n',
      stderr: '',
    });
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();
    expect(await h.ctx.jobs.get(job.id)).toMatchObject({ state: 'succeeded' });
    expect(await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toHaveLength(1);
    expect((await instanceOf()).availableBuildId).toBe('3');
  });

  it('stores the available id only when the restart reaches stop; a cancel in announce retries the same build', async () => {
    await runningInstance();
    const base = h.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
    entries.push([
      'fake-game',
      {
        ...base,
        commands: {
          updateCheck: ['gw-update-check'],
          players: ['gw-players'],
          announce: ['gw-announce'],
        },
      },
    ]);
    h.ctx.adapters = new Map(entries);
    h.ctx.announceWindowMs = 60_000;
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_10);
    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '3\n', stderr: '' });

    const firstCheck = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    for (let i = 0; i < 20; i += 1) await settle();
    const firstRestart = (await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' }))[0];
    expect(await h.ctx.jobs.get(firstCheck.id)).toMatchObject({ state: 'succeeded' });
    expect(firstRestart).toMatchObject({ state: 'running', step: 'announce' });
    expect((await instanceOf()).availableBuildId).toBeNull();

    await h.commands.cancelJob(firstRestart?.id ?? '');
    await h.drive();
    expect(await h.ctx.jobs.get(firstRestart?.id ?? '')).toMatchObject({ state: 'cancelled' });
    expect((await instanceOf()).availableBuildId).toBeNull();

    h.runtime.execResult('plain-one', ['gw-players'], { exitCode: 0, stdout: '0\n', stderr: '' });
    await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();
    expect(await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toHaveLength(2);
    expect((await instanceOf()).availableBuildId).toBe('2');
  });

  it.each(['queued', 'running'] as const)('does not queue a second restart when one is already %s', async (state) => {
    await runningInstance();
    await h.ctx.jobs.insert({
      id: 'restart-existing',
      instanceId: 'plain-one',
      kind: 'restart',
      state,
      step: state === 'running' ? 'stop' : null,
      progress: null,
      attempt: 1,
      actor: 'operator',
      errorCode: null,
      errorMessage: null,
      createdAt: h.clock.now(),
      startedAt: state === 'running' ? h.clock.now() : null,
      finishedAt: null,
    });
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_10);
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive();
    const stored = await h.ctx.jobs.get(job.id);
    expect(stored).toMatchObject({ state: 'succeeded' });
    expect(stored?.log.map((entry) => entry.line).join('\n')).toContain('restart is already');
    const restarts = await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' });
    expect(restarts.map((restart) => restart.id)).toEqual(['restart-existing']);
  });

  it('update-check ends before the queued restart runs, and that restart waits up to 60 min for health', async () => {
    await runningInstance();
    let calls = 0;
    h.runtime.execResult('plain-one', ['gw-update-check'], EXIT_10);
    const originalExec = h.runtime.exec.bind(h.runtime);
    h.runtime.exec = (id, argv, opts) => {
      if (argv[0] === 'gw-update-check') {
        calls += 1;
        if (calls > 1) return Promise.resolve(EXIT_0);
      }
      return originalExec(id, argv, opts);
    };
    // Longer than the fake-game adapter's 60 s readiness timeout, shorter than the 60 min install timeout.
    h.runtime.setStartDelay(90_000);
    const job = await queueUpdateCheck(h.ctx, 'plain-one', 'scheduler');
    await h.drive(600);
    const check = await h.ctx.jobs.get(job.id);
    const restart = (await h.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' }))[0];
    expect(check).toMatchObject({ state: 'succeeded' });
    expect(restart).toMatchObject({ state: 'succeeded' });
    expect(check?.finishedAt?.getTime() ?? 0).toBeLessThanOrEqual(restart?.startedAt?.getTime() ?? 0);
    const log = (await h.ctx.jobs.get(restart?.id ?? ''))?.log.map((entry) => entry.line).join('\n') ?? '';
    expect(log).toContain('waiting until healthy (up to 3600 s)');
    expect((await instanceOf()).buildId).toBe('2');
  });
});
