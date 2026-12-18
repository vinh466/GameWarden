// REQ-LC-012 / REQ-LC-003: image update with rollback, against the fake runtime.
import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, settle, type Harness } from '../../../test/app-harness.ts';
import { getInstance } from '../reads.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

const CONTRACT_LABEL = 'io.github.vinh466.gamewarden.contract';
const REPO = 'ghcr.io/vinh466/gamewarden/fake-game';
const OLD = `${REPO}:0.1.0`;
const NEW = `${REPO}:0.2.0`;

function pinAdapterImage(version: string): void {
  const base = h.ctx.adapters.get('fake-game');
  if (!base) throw new Error('fake-game adapter missing');
  const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
  entries.push(['fake-game', { ...base, image: { repository: REPO, version } }]);
  h.ctx.adapters = new Map(entries);
}

const instanceOf = async (id = 'fake-one') => {
  const instance = await h.ctx.instances.get(id);
  if (!instance) throw new Error(`no instance ${id}`);
  return instance;
};
const container = async (id = 'fake-one') => (await h.runtime.list()).find((entry) => entry.instanceId === id);
const callsOf = (method: string) => h.runtime.calls.filter((call) => call.method === method);
const jobOf = async (jobId: string) => {
  const job = await h.ctx.jobs.get(jobId);
  if (!job) throw new Error(`no job ${jobId}`);
  return job;
};

async function installed(opts: { running: boolean }): Promise<void> {
  pinAdapterImage('0.1.0');
  h.runtime.setImageLabels(OLD, { [CONTRACT_LABEL]: '1' });
  h.runtime.setImageLabels(NEW, { [CONTRACT_LABEL]: '1' });
  await h.commands.create({ name: 'fake-one', adapterId: 'fake-game', startAfterInstall: opts.running }, 'operator');
  await h.drive();
  pinAdapterImage('0.2.0');
}

/** Containers of the new image never become healthy; the old one does at once. */
function newImageNeverHealthy(oldDelayMs = 0): void {
  const start = h.runtime.start.bind(h.runtime);
  h.runtime.start = async (id: string) => {
    const image = (await container(id))?.image;
    h.runtime.setStartDelay(image === NEW ? 10_000_000 : oldDelayMs);
    return start(id);
  };
}

describe('update-image', () => {
  it('U1: a running server gets the new image, imageRef is stored and no crash is counted', async () => {
    await installed({ running: true });
    expect((await container())?.image).toBe(OLD);
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    const job = await jobOf(jobId);
    expect(job).toMatchObject({ state: 'succeeded', step: 'wait-healthy' });
    expect(job.log.map((entry) => entry.line)).toContain(`image is now ${NEW}`);
    const instance = await instanceOf();
    expect(instance).toMatchObject({ imageRef: NEW, state: 'running', desired: 'running', crashCount: 0 });
    expect(instance.lastExitAt).not.toBeNull();
    expect(await container()).toMatchObject({ image: NEW, info: { status: 'running', health: 'healthy' } });
    expect(callsOf('stop').length).toBeGreaterThan(0);
    expect((await getInstance(h.ctx, 'fake-one')).imageUpdateAvailable).toBe(false);
    expect((await h.activityRows()).map((row) => row.action)).toContain('instance.update-image');
  });

  it('U2: a new image that never gets healthy is rolled back: old image ensured and started, job failed rolled-back', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    const job = await jobOf(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'rolled-back' });
    expect(job.errorMessage).toContain('not healthy after 60 s');
    expect(job.errorMessage).toContain(OLD);
    const instance = await instanceOf();
    expect(instance).toMatchObject({ imageRef: OLD, state: 'running', crashCount: 0, faultedReason: null });
    expect(await container()).toMatchObject({ image: OLD, info: { status: 'running', health: 'healthy' } });
    const failed = (await h.activityRows()).find((row) => row.action === 'job.failed');
    expect(failed?.details).toMatchObject({ kind: 'update-image', errorCode: 'rolled-back' });
    const detail = await getInstance(h.ctx, 'fake-one');
    expect(detail.imageUpdateAvailable).toBe(true);
    expect(detail.lastImageUpdateError).toMatchObject({ code: 'rolled-back' });
    expect(detail.lastImageUpdateError?.message).toContain('Rolled back');
  });

  it('U3: contract label 2 fails before anything stops', async () => {
    await installed({ running: true });
    h.runtime.setImageLabels(NEW, { [CONTRACT_LABEL]: '2' });
    const stopsBefore = callsOf('stop').length;
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'failed', errorCode: 'image-contract', step: 'check-contract' });
    expect(callsOf('stop')).toHaveLength(stopsBefore);
    expect(await container()).toMatchObject({ image: OLD, info: { status: 'running' } });
    expect((await instanceOf()).imageRef).toBe(OLD);
  });

  it('U3b: a missing contract label fails before anything stops', async () => {
    await installed({ running: true });
    h.runtime.setImageLabels(NEW, {});
    const stopsBefore = callsOf('stop').length;
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    const job = await jobOf(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'image-contract', step: 'check-contract' });
    expect(job.errorMessage).toContain(`missing contract label ${CONTRACT_LABEL}`);
    expect(callsOf('stop')).toHaveLength(stopsBefore);
    expect(await container()).toMatchObject({ image: OLD, info: { status: 'running' } });
    expect((await instanceOf()).imageRef).toBe(OLD);
  });

  it('U4: a stopped server is updated without being started', async () => {
    await installed({ running: false });
    const startsBefore = callsOf('start').length;
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'succeeded' });
    expect(callsOf('start')).toHaveLength(startsBefore);
    expect(await instanceOf()).toMatchObject({ imageRef: NEW, state: 'stopped', desired: 'stopped' });
    expect((await container())?.image).toBe(NEW);
  });

  it('U5: the rollback pulls the previous image when it is missing', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    h.runtime.setImageLabels(OLD, null);
    const pullsBefore = callsOf('pull').length;
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'failed', errorCode: 'rolled-back' });
    expect(
      callsOf('pull')
        .slice(pullsBefore)
        .map((call) => call.args[0]),
    ).toContain(OLD);
    expect((await container())?.image).toBe(OLD);
  });

  it('U6: a failed rollback faults the instance with rollback-failed', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    const ensure = h.runtime.ensure.bind(h.runtime);
    h.runtime.ensure = (id, spec) =>
      spec.image === OLD &&
      h.runtime.calls.some((call) => call.method === 'ensure' && (call.args[1] as { image: string }).image === NEW)
        ? Promise.reject(new Error('disk full'))
        : ensure(id, spec);
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    const job = await jobOf(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'rollback-failed' });
    expect(job.errorMessage).toContain('disk full');
    expect(await instanceOf()).toMatchObject({ state: 'faulted', faultedReason: 'rollback-failed', imageRef: OLD });
    const faulted = (await h.activityRows()).find((row) => row.action === 'instance.faulted');
    expect(faulted?.details).toMatchObject({ reason: 'rollback-failed' });
  });

  it('U7: cancel in wait-healthy rolls back and ends cancelled; cancel in stop is refused', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.elapse(10);
    expect((await jobOf(jobId)).step).toBe('wait-healthy');
    await h.commands.cancelJob(jobId);
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'cancelled' });
    expect(await instanceOf()).toMatchObject({ imageRef: OLD, state: 'running' });
    expect(await container()).toMatchObject({ image: OLD, info: { status: 'running', health: 'healthy' } });
  });

  it('U7b: cancel in the stop step answers not-cancellable and the update completes', async () => {
    await installed({ running: true });
    h.runtime.setStopBehaviour('fake-one', { hang: true });
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.elapse(3);
    expect((await jobOf(jobId)).step).toBe('stop');
    await expect(h.commands.cancelJob(jobId)).rejects.toMatchObject({ code: 'not-cancellable' });
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'succeeded' });
    expect((await instanceOf()).imageRef).toBe(NEW);
  });

  it('U8: updates only go forward; an equal or older pin is refused and shown as such', async () => {
    await installed({ running: true });
    pinAdapterImage('0.1.0');
    await expect(h.commands.updateImage('fake-one', 'operator')).rejects.toMatchObject({ code: 'no-image-update' });
    pinAdapterImage('0.0.9');
    await expect(h.commands.updateImage('fake-one', 'operator')).rejects.toMatchObject({ code: 'no-image-update' });
    const detail = await getInstance(h.ctx, 'fake-one');
    expect(detail).toMatchObject({ imageUpdateAvailable: false, imageUpdate: 'older', adapterImage: `${REPO}:0.0.9` });
    pinAdapterImage('0.2.0');
    expect(await getInstance(h.ctx, 'fake-one')).toMatchObject({
      imageUpdateAvailable: true,
      imageUpdate: 'available',
      adapterImage: NEW,
    });
  });

  it('U10: not installed, busy and unknown instances are refused', async () => {
    await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await expect(h.commands.updateImage('fake-one', 'operator')).rejects.toMatchObject({ code: 'busy' });
    await h.drive();
    pinAdapterImage('0.2.0');
    await h.insertInstance({ id: 'plain-one', name: 'plain-one' });
    await expect(h.commands.updateImage('plain-one', 'operator')).rejects.toMatchObject({ code: 'not-installed' });
    await expect(h.commands.updateImage('nope', 'operator')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('U11: while the job runs the instance is updating, exclusive, and other commands answer busy', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.elapse(10);
    expect((await instanceOf()).state).toBe('updating');
    await expect(h.commands.updateImage('fake-one', 'operator')).rejects.toMatchObject({ code: 'busy' });
    await expect(h.commands.stop('fake-one', 'operator')).rejects.toMatchObject({ code: 'busy' });
    await h.drive();
    expect((await jobOf(jobId)).state).toBe('failed');
    await settle();
  });

  it('U12: the kept error is cleared by the next successful update', async () => {
    await installed({ running: true });
    h.runtime.setImageLabels(NEW, { [CONTRACT_LABEL]: '2' });
    await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    expect((await getInstance(h.ctx, 'fake-one')).lastImageUpdateError).toMatchObject({ code: 'image-contract' });
    h.runtime.setImageLabels(NEW, { [CONTRACT_LABEL]: '1' });
    await h.commands.updateImage('fake-one', 'operator');
    await h.drive();
    expect((await getInstance(h.ctx, 'fake-one')).lastImageUpdateError).toBeNull();
  });

  it('U13: a cancel during the rollback is refused; the rollback finishes and the job fails rolled-back', async () => {
    await installed({ running: true });
    // The new image never gets healthy; the old one needs 30 s, so the rollback is observable.
    newImageNeverHealthy(30_000);
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.elapse(72);
    expect((await jobOf(jobId)).step).toBe('rollback');
    await expect(h.commands.cancelJob(jobId)).rejects.toMatchObject({ code: 'not-cancellable' });
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'failed', errorCode: 'rolled-back' });
    expect((await container())?.image).toBe(OLD);
  });

  it('U14: cancel in wait-healthy, then the rollback fails: the job is failed rollback-failed, not cancelled', async () => {
    await installed({ running: true });
    newImageNeverHealthy();
    const ensure = h.runtime.ensure.bind(h.runtime);
    h.runtime.ensure = (id, spec) =>
      spec.image === OLD &&
      h.runtime.calls.some((call) => (call.args[1] as { image?: string } | undefined)?.image === NEW)
        ? Promise.reject(new Error('disk full'))
        : ensure(id, spec);
    const { jobId } = await h.commands.updateImage('fake-one', 'operator');
    await h.elapse(10);
    await h.commands.cancelJob(jobId);
    await h.drive();
    expect(await jobOf(jobId)).toMatchObject({ state: 'failed', errorCode: 'rollback-failed' });
    expect(await instanceOf()).toMatchObject({ state: 'faulted', faultedReason: 'rollback-failed' });
  });
});
