import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, settle, type Harness } from '../../test/app-harness.ts';
import { specHash } from '../domain/spec-hash.ts';
import { loadSecrets } from './context.ts';
import { deletePlan } from './jobs/delete.ts';
import { CONTRACT_LABEL } from './jobs/install.ts';
import { buildSpec } from './spec.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

const instanceOf = async (id: string) => {
  const instance = await h.ctx.instances.get(id);
  if (!instance) throw new Error(`no instance ${id}`);
  return instance;
};
const container = async (id: string) => (await h.runtime.list()).find((entry) => entry.instanceId === id);
const callsOf = (method: string) => h.runtime.calls.filter((call) => call.method === method);
const actions = async () => (await h.activityRows()).map((row) => row.action).reverse();

async function installed(name = 'fake-one', startAfterInstall = false): Promise<void> {
  await h.commands.create({ name, adapterId: 'fake-game', startAfterInstall }, 'operator');
  await h.drive();
}

describe('install', () => {
  it('create → install → stopped and installed, with the container exited and the volume ensured', async () => {
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    expect((await instanceOf('fake-one')).state).toBe('installing');
    await h.drive();
    const instance = await instanceOf('fake-one');
    expect(instance).toMatchObject({ state: 'stopped', desired: 'stopped', crashCount: 0 });
    expect(instance.installedAt).toEqual(h.clock.now());
    expect((await container('fake-one'))?.info.status).toBe('exited');
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded', attempt: 1, step: 'mark-installed' });
    expect(job?.log.map((entry) => entry.line)).toContain('installed');
    expect(instance.lastExitAt).not.toBeNull();
    expect(h.events.some((e) => e.type === 'instance.updated' && e.data.state === 'installing')).toBe(true);
    expect(h.events.at(-1)).toMatchObject({ type: 'instance.updated', data: { state: 'stopped' } });
  });

  it('with startAfterInstall the instance ends running', async () => {
    await installed('fake-one', true);
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', desired: 'running' });
    expect((await instanceOf('fake-one')).runningSince).not.toBeNull();
  });

  it('skips the pull for a present pinned image, pulls a missing or unpinned one', async () => {
    const image = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0';
    h.runtime.setImageLabels(image, { 'io.github.vinh466.gamewarden.contract': '1' });
    await installed('fake-one');
    expect(callsOf('pull')).toHaveLength(0);
    const pull = h.runtime.pull.bind(h.runtime);
    h.runtime.pull = async (ref, onProgress, signal) => {
      await pull(ref, onProgress, signal);
      h.runtime.setImageLabels(ref, { 'io.github.vinh466.gamewarden.contract': '1' });
    };
    h.runtime.setImageLabels(image, null);
    await installed('fake-two');
    expect(callsOf('pull')).toHaveLength(1);
  });

  it('failed start twice then success → install succeeds on attempt 3', async () => {
    const original = h.runtime.start.bind(h.runtime);
    let failures = 2;
    h.runtime.start = (id) => (failures-- > 0 ? Promise.reject(new Error('start failed')) : original(id));
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded', attempt: 3 });
    expect(job?.log.map((entry) => entry.line)).toContain('retrying in 15 s');
    expect(job?.log.map((entry) => entry.line)).toContain('retrying in 60 s');
    expect((await instanceOf('fake-one')).state).toBe('stopped');
  });

  it('fails after the retries with the last container log lines in the error', async () => {
    const original = h.runtime.start.bind(h.runtime);
    h.runtime.start = async (id) => {
      h.runtime.pushLog(id, 'steamcmd: disk full');
      await original(id);
      h.runtime.crash(id, 1);
    };
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', attempt: 4, errorCode: 'container-exited' });
    expect(job?.errorMessage).toContain('exited with code 1');
    expect(job?.errorMessage).toContain('steamcmd: disk full');
    expect((await instanceOf('fake-one')).state).toBe('not-installed');
    expect((await container('fake-one'))?.info.status).not.toBe('running');
    expect(await actions()).toContain('job.failed');
  });

  it('a runtime refusal fails the job at once, with the message, and is never retried', async () => {
    h.runtime.ensure = () =>
      Promise.reject(new Error('refusing: container gw-main-fake-one is not labelled for core main'));
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', attempt: 1, errorCode: 'refusing' });
    expect(job?.errorMessage).toContain('refusing: container gw-main-fake-one');
  });

  it('wait-healthy times out as a failure, not a cancel', async () => {
    h.runtime.setStartDelay(1_000_000_000);
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive(20_000);
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'readiness-timeout', attempt: 4 });
  });

  it('cancel while waiting for health aborts the step, kills the container and frees the queue', async () => {
    h.runtime.setStartDelay(10_000_000);
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.elapse(10);
    expect(await h.ctx.runner.cancel(jobId)).toBe('aborting');
    await h.drive();
    expect((await h.ctx.jobs.get(jobId))?.state).toBe('cancelled');
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'not-installed', installedAt: null });
    expect(callsOf('kill')).toHaveLength(1);
    expect((await container('fake-one'))?.info.status).toBe('exited');
  });

  it('a failed pull is retried from the pull step; if it keeps failing the error is the pull error', async () => {
    const image = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0';
    const originalLabels = h.runtime.imageLabels.bind(h.runtime);
    let missing = 2;
    h.runtime.imageLabels = async (ref) => {
      if (ref === image && missing > 0) {
        missing -= 1;
        return null;
      }
      return originalLabels(ref);
    };
    const original = h.runtime.pull.bind(h.runtime);
    let failures = 1;
    let pulls = 0;
    h.runtime.pull = (imageRef, onProgress, signal) =>
      (pulls++, failures-- > 0) ? Promise.reject(new Error('pull denied')) : original(imageRef, onProgress, signal);
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    expect(await h.ctx.jobs.get(jobId)).toMatchObject({ state: 'succeeded', attempt: 2 });
    expect(pulls).toBe(2);

    h.runtime.imageLabels = async (ref) => (ref === image ? null : originalLabels(ref));
    h.runtime.pull = () => Promise.reject(new Error('pull denied'));
    const second = await h.commands.create(
      { name: 'fake-two', adapterId: 'fake-game', ports: { game: 27950 } },
      'operator',
    );
    await h.drive();
    const job = await h.ctx.jobs.get(second.jobId);
    expect(job).toMatchObject({ state: 'failed', attempt: 4 });
    expect(job?.errorMessage).toBe('pull denied');
  });

  it('only one install downloads at a time (host-wide lock)', async () => {
    const base = h.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const imageOne = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0';
    const imageTwo = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.1';
    const originalLabels = h.runtime.imageLabels.bind(h.runtime);
    const missing = new Set([imageOne, imageTwo]);
    h.runtime.imageLabels = async (ref) => {
      if (missing.delete(ref)) return null;
      if (ref === imageOne || ref === imageTwo) return { [CONTRACT_LABEL]: '1' };
      return originalLabels(ref);
    };
    h.runtime.setStartDelay(30_000);
    await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
    entries.push([
      'fake-game',
      { ...base, image: { repository: 'ghcr.io/vinh466/gamewarden/fake-game', version: '0.2.1' } },
    ]);
    h.ctx.adapters = new Map(entries);
    await h.commands.create({ name: 'fake-two', adapterId: 'fake-game', ports: { game: 27950 } }, 'operator');
    await h.elapse(10);
    expect(callsOf('pull')).toHaveLength(1);
    await h.drive();
    expect(callsOf('pull')).toHaveLength(2);
    expect((await instanceOf('fake-two')).state).toBe('stopped');
  });
});

describe('start, stop, restart', () => {
  it('start → running; stop → stopped, acknowledging the exit (no crash counted)', async () => {
    await installed();
    await h.commands.start('fake-one', 'operator');
    await h.drive();
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', desired: 'running' });
    expect((await instanceOf('fake-one')).lastStartedAt).not.toBeNull();
    h.runtime.setStopBehaviour('fake-one', { exitCode: 143 });
    await h.commands.stop('fake-one', 'operator');
    await h.drive();
    const instance = await instanceOf('fake-one');
    expect(instance).toMatchObject({ state: 'stopped', desired: 'stopped', crashCount: 0, lastExitCode: 143 });
    expect(instance.lastExitAt).toEqual((await container('fake-one'))?.info.finishedAt);
    const stopJob = (await h.ctx.jobs.list({ instanceId: 'fake-one', kind: 'stop' }))[0];
    const log = (await h.ctx.jobs.get(stopJob?.id ?? ''))?.log.map((entry) => entry.line);
    expect(log).toContain('exit code 143: the world may not be saved');
    expect(await actions()).toEqual(['instance.created', 'instance.start', 'instance.stop']);
  });

  it('clean stop logs exit code 0 with no warning', async () => {
    await installed();
    await h.commands.start('fake-one', 'operator');
    await h.drive();
    await h.commands.stop('fake-one', 'operator');
    await h.drive();
    const instance = await instanceOf('fake-one');
    expect(instance).toMatchObject({ state: 'stopped', desired: 'stopped', lastExitCode: 0 });
    const stopJob = (await h.ctx.jobs.list({ instanceId: 'fake-one', kind: 'stop' }))[0];
    const log = (await h.ctx.jobs.get(stopJob?.id ?? ''))?.log.map((entry) => entry.line);
    expect(log).toContain('exit code 0');
    expect(log?.some((line) => line.includes('may not be saved'))).toBe(false);
  });

  it('REQ-LC-006: start then stop queued back to back ends stopped', async () => {
    await installed();
    await h.commands.start('fake-one', 'operator');
    await h.commands.stop('fake-one', 'operator');
    await h.drive();
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'stopped', desired: 'stopped' });
    h.runtime.calls.length = 0;
    await h.commands.stop('fake-one', 'operator');
    await h.commands.start('fake-one', 'operator');
    await h.drive();
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', desired: 'running' });
    expect(callsOf('start')).toHaveLength(1);
    expect(callsOf('stop')).toHaveLength(0);
  });

  it('stop pressed while starting: stops without counting a crash', async () => {
    await installed();
    h.runtime.setStartDelay(1_000_000_000);
    await h.commands.start('fake-one', 'operator');
    await h.elapse(10);
    await h.commands.stop('fake-one', 'operator');
    await h.elapse(200);
    await h.drive();
    const instance = await instanceOf('fake-one');
    expect(instance).toMatchObject({ state: 'stopped', desired: 'stopped', crashCount: 0, nextRestartAt: null });
    expect(instance.lastExitAt).toEqual((await container('fake-one'))?.info.finishedAt);
    expect((await actions()).filter((a) => a === 'instance.crashed' || a === 'instance.faulted')).toEqual([]);
  });

  it('a failed restart is handled as a start: converge brings the instance back', async () => {
    await installed('fake-one', true);
    const original = h.runtime.start.bind(h.runtime);
    let failures = 1;
    h.runtime.start = (id) => (failures-- > 0 ? Promise.reject(new Error('start failed')) : original(id));
    const { jobId } = await h.commands.restart('fake-one', 'operator');
    await h.drive();
    expect((await h.ctx.jobs.get(jobId))?.state).toBe('failed');
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', crashCount: 0 });
    expect((await h.ctx.jobs.list({ instanceId: 'fake-one', kind: 'start' })).length).toBeGreaterThan(0);
  });

  it('restart: stop, acknowledge, start, wait; the instance is stopping during the stop step', async () => {
    await installed('fake-one', true);
    h.events.length = 0;
    const { jobId } = await h.commands.restart('fake-one', 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded', kind: 'restart' });
    const methods = h.runtime.calls.map((call) => call.method).filter((m) => ['stop', 'start'].includes(m));
    expect(methods.slice(-2)).toEqual(['stop', 'start']);
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', crashCount: 0 });
    const states = h.events.flatMap((e) => (e.type === 'instance.updated' ? [e.data.state] : []));
    expect(states).toContain('stopping');
    expect(states.at(-1)).toBe('running');
  });

  it('a settings change → the next start recreates the container (new hash), volumes not removed', async () => {
    await installed('fake-one', true);
    const before = await container('fake-one');
    await h.commands.update('fake-one', { settings: { world: 'second-world' } }, 'operator');
    expect((await container('fake-one'))?.containerId).toBe(before?.containerId);
    await h.commands.stop('fake-one', 'operator');
    await h.drive();
    await h.commands.start('fake-one', 'operator');
    await h.drive();
    const ensures = callsOf('ensure');
    const hashes = ensures.map((call) => specHash(call.args[1] as Parameters<typeof specHash>[0]));
    expect(new Set(hashes).size).toBe(2);
    const instance = await instanceOf('fake-one');
    const expected = specHash(
      buildSpec(instance, h.ctx.adapters.get('fake-game')!, await loadSecrets(h.ctx, 'fake-one'), h.ctx.settings),
    );
    expect((await container('fake-one'))?.info.specHash).toBe(expected);
    expect((await container('fake-one'))?.containerId).not.toBe(before?.containerId);
    expect(callsOf('remove')).toHaveLength(0);
    expect(instance.state).toBe('running');
  });
});

describe('delete', () => {
  it('keeps the volumes without purge', async () => {
    await installed('fake-one', true);
    const { jobId } = await h.commands.delete('fake-one', { purge: false }, 'operator');
    await h.drive();
    expect((await h.ctx.jobs.get(jobId))?.state).toBe('succeeded');
    expect(await h.ctx.instances.get('fake-one')).toBeUndefined();
    expect(await h.ctx.secrets.list('fake-one')).toEqual({});
    expect(await container('fake-one')).toBeUndefined();
    expect(callsOf('remove').map((call) => call.args[1])).toEqual([{ volumes: false, volumeNames: [] }]);
    expect(h.events).toContainEqual({ type: 'instance.removed', data: { id: 'fake-one' } });
    expect(await actions()).toContain('instance.deleted');
  });

  it('purge removes the volumes too', async () => {
    await installed('pal-one');
    await h.commands.create({ name: 'pal-two', adapterId: 'palworld' }, 'operator');
    await h.drive();
    await h.commands.delete('pal-two', { purge: true, confirmName: 'pal-two' }, 'operator');
    await h.drive();
    expect(callsOf('remove').map((call) => call.args[1])).toContainEqual({
      volumes: true,
      volumeNames: ['server', 'data'],
    });
    expect(await h.ctx.instances.get('pal-two')).toBeUndefined();
  });

  it('cancels queued work and aborts a running install', async () => {
    h.runtime.setStartDelay(10_000_000);
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.elapse(5);
    await h.commands.delete('fake-one', { purge: false }, 'operator');
    await h.drive();
    expect((await h.ctx.jobs.get(jobId))?.state).toBe('cancelled');
    expect(await h.ctx.instances.get('fake-one')).toBeUndefined();
  });

  it('refuses a purge up front when the adapter is not loaded, before anything is queued', async () => {
    await h.insertInstance({ id: 'gone-one', name: 'gone-one', adapterId: 'gone-game', installedAt: h.clock.now() });
    let caught: unknown;
    try {
      await h.commands.delete('gone-one', { purge: true, confirmName: 'gone-one' }, 'operator');
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'adapter-missing',
      message: 'adapter gone-game is not loaded; load it or delete without purge',
    });
    expect(await h.ctx.jobs.list({ instanceId: 'gone-one' })).toEqual([]);
    expect(await h.ctx.instances.get('gone-one')).toBeDefined();
  });

  it('keeps the job-level failure as a second guard in the delete plan', async () => {
    const plan = deletePlan(h.ctx, 'gone-one', undefined, true, 'gone-game');
    const removeVolumes = plan.steps.find((step) => step.name === 'remove-volumes');
    expect(removeVolumes).toBeDefined();
    await expect(
      removeVolumes?.run({
        log: () => undefined,
        progress: () => undefined,
        signal: new AbortController().signal,
        setStep: () => Promise.resolve(),
        attempt: 1,
      }),
    ).rejects.toThrow('adapter gone-game is not loaded; volumes were not purged');
  });

  it('a foreign volume or container refusal fails the delete job with the message', async () => {
    await installed('fake-one');
    h.runtime.remove = () => Promise.reject(new Error('refusing: volume gw-main-fake-one-data is not labelled'));
    const { jobId } = await h.commands.delete('fake-one', { purge: true, confirmName: 'fake-one' }, 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'refusing' });
    expect(job?.errorMessage).toContain('refusing: volume');
    expect(await h.ctx.instances.get('fake-one')).toBeDefined();
  });
});

describe('converge', () => {
  it('a crash is counted, backed off 10 s and restarted; start command clears the counters', async () => {
    await installed('fake-one', true);
    h.clock.advance(1000);
    h.runtime.crash('fake-one', 137);
    h.ctx.queues.enqueueConverge('fake-one');
    await h.elapse(5);
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'stopped', crashCount: 1, lastExitCode: 137 });
    await h.elapse(15);
    await h.drive();
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', crashCount: 1 });
    const crashed = (await h.activityRows()).find((row) => row.action === 'instance.crashed');
    expect(crashed?.details).toMatchObject({ exitCode: 137, reason: 'exit' });
    await h.commands.start('fake-one', 'operator');
    expect((await instanceOf('fake-one')).crashCount).toBe(0);
  });

  it('five crashes in the window fault the instance (crash-limit)', async () => {
    await installed('fake-one', true);
    for (let i = 0; i < 5; i += 1) {
      h.clock.advance(1000);
      h.runtime.crash('fake-one', 1);
      h.ctx.queues.enqueueConverge('fake-one');
      await h.elapse(301);
      await h.drive();
    }
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'faulted', faultedReason: 'crash-limit' });
    expect((await h.activityRows())[0]).toMatchObject({ action: 'instance.faulted', result: 'failed' });
    await h.commands.start('fake-one', 'operator');
    await h.drive();
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'running', faultedReason: null, crashCount: 0 });
  });

  it('a readiness timeout stops the container and counts a crash with reason readiness-timeout', async () => {
    await installed('fake-one');
    h.runtime.setStartDelay(1_000_000_000);
    await h.commands.start('fake-one', 'operator');
    await h.elapse(3000);
    await h.drive();
    const rows = await h.activityRows();
    const crashed = rows.filter((row) => row.action === 'instance.crashed');
    expect(crashed.length).toBeGreaterThanOrEqual(1);
    expect(crashed[0]?.details).toMatchObject({ reason: 'readiness-timeout' });
    expect(await instanceOf('fake-one')).toMatchObject({ state: 'faulted', faultedReason: 'crash-limit' });
    expect((await container('fake-one'))?.info.status).toBe('exited');
  });

  it('desired stopped while running: converge stops it', async () => {
    await installed('fake-one', true);
    await h.ctx.instances.update('fake-one', { desired: 'stopped' });
    h.ctx.queues.enqueueConverge('fake-one');
    await h.drive();
    expect((await instanceOf('fake-one')).state).toBe('stopped');
  });

  it('a converge for a deleted instance does nothing', async () => {
    h.ctx.queues.enqueueConverge('ghost');
    await h.drive();
    await settle();
    expect(h.runtime.calls.filter((call) => call.method !== 'list')).toHaveLength(0);
  });
});
