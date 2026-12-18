import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, type Harness } from '../../test/app-harness.ts';
import { AppError } from './errors.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

async function rejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the command to be refused');
}

describe('commands: create', () => {
  it('invalid setting → invalid at settings.maxPlayers', async () => {
    const error = await rejection(
      h.commands.create({ name: 'pal-one', adapterId: 'palworld', settings: { maxPlayers: 99 } }, 'operator'),
    );
    expect(error.code).toBe('invalid');
    expect(error.details).toMatchObject({ issues: [{ path: 'settings.maxPlayers' }] });
    expect(await h.ctx.instances.list()).toHaveLength(0);
  });

  it('refuses a bad name and an unknown adapter as invalid', async () => {
    const badName = await rejection(h.commands.create({ name: 'Bad Name', adapterId: 'palworld' }, 'operator'));
    expect(badName).toMatchObject({ code: 'invalid', details: { issues: [{ path: 'name' }] } });
    const unknown = await rejection(h.commands.create({ name: 'pal-one', adapterId: 'nope' }, 'operator'));
    expect(unknown.code).toBe('invalid');
  });

  it('refuses the reserved name "new" as invalid at name', async () => {
    const error = await rejection(h.commands.create({ name: 'new', adapterId: 'palworld' }, 'operator'));
    expect(error).toMatchObject({ code: 'invalid', details: { issues: [{ path: 'name' }] } });
    expect(await h.ctx.instances.list()).toHaveLength(0);
  });

  it('taken port → port-conflict naming the holder (foreign container, other instance, host program)', async () => {
    h.runtime.addForeignPort(8211, 'udp', 'someone-elses-container');
    const foreign = await rejection(
      h.commands.create({ name: 'pal-one', adapterId: 'palworld', ports: { game: 8211 } }, 'operator'),
    );
    expect(foreign.code).toBe('port-conflict');
    expect(foreign.message).toContain('someone-elses-container');
    expect(foreign.details).toMatchObject({ port: 8211, holder: 'someone-elses-container' });

    h.takenPorts.add('8212/udp');
    const program = await rejection(
      h.commands.create({ name: 'pal-one', adapterId: 'palworld', ports: { game: 8212 } }, 'operator'),
    );
    expect(program.message).toContain('another program on the host');

    await h.commands.create({ name: 'pal-one', adapterId: 'palworld', ports: { game: 8213 } }, 'operator');
    const other = await rejection(
      h.commands.create({ name: 'pal-two', adapterId: 'palworld', ports: { game: 8213 } }, 'operator'),
    );
    expect(other.message).toContain('pal-one');
  });

  it('a new instance gets the default port, or the next free one', async () => {
    h.takenPorts.add('8211/udp');
    h.runtime.addForeignPort(8212, 'udp', 'x');
    const { instance } = await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    expect(instance.ports).toEqual([{ name: 'game', host: 8213, container: 8211, protocol: 'udp' }]);
  });

  it('same name twice → name-taken', async () => {
    await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    const error = await rejection(h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator'));
    expect(error.code).toBe('name-taken');
  });

  it('REQ-OPS-007: a container or volume of this Core id without a row → name-taken, nothing created', async () => {
    h.runtime.addOrphanResource('volume', 'pal-one');
    const error = await rejection(h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator'));
    expect(error.code).toBe('name-taken');
    expect(error.details).toMatchObject({ kind: 'volume' });
    expect(await h.ctx.instances.list()).toHaveLength(0);
    expect(h.runtime.calls.some((call) => call.method === 'ensure')).toBe(false);
    // Another name is not affected.
    await h.commands.create({ name: 'pal-two', adapterId: 'palworld' }, 'operator');
  });

  it('inserts a not-installed instance, queues install and records activity', async () => {
    const { instance, jobId } = await h.commands.create(
      { name: 'pal-one', adapterId: 'palworld', settings: { maxPlayers: 4 } },
      'operator',
    );
    expect(instance).toMatchObject({
      id: 'pal-one',
      desired: 'stopped',
      imageRef: 'ghcr.io/vinh466/gamewarden/palworld:0.2.0',
      settings: { maxPlayers: 4, serverName: 'GameWarden Palworld', backupSaveData: true },
    });
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ kind: 'install', actor: 'operator' });
    expect((await h.activityRows()).map((row) => row.action)).toEqual(['instance.created']);
  });
});

describe('commands: refusals', () => {
  it('start before install → not-installed', async () => {
    await h.insertInstance();
    const error = await rejection(h.commands.start('plain-one', 'operator'));
    expect(error.code).toBe('not-installed');
  });

  it('stop while installing → busy with the job id', async () => {
    const { jobId } = await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    const error = await rejection(h.commands.stop('pal-one', 'operator'));
    expect(error.code).toBe('busy');
    expect(error.details).toMatchObject({ jobId });
    for (const refused of [
      h.commands.start('pal-one', 'operator'),
      h.commands.restart('pal-one', 'operator'),
      h.commands.install('pal-one', 'operator'),
      h.commands.update('pal-one', { settings: {} }, 'operator'),
    ]) {
      expect((await rejection(refused)).code).toBe('busy');
    }
  });

  it('install, restart and update with an unloaded adapter → adapter-missing', async () => {
    await h.insertInstance({ id: 'gone-one', name: 'gone-one', adapterId: 'gone-game', installedAt: null });
    const install = await rejection(h.commands.install('gone-one', 'operator'));
    expect(install.code).toBe('adapter-missing');

    await h.commands.create({ name: 'fake-run', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    await h.commands.start('fake-run', 'operator');
    await h.drive();
    await h.ctx.instances.update('fake-run', { adapterId: 'gone-game' });
    const restart = await rejection(h.commands.restart('fake-run', 'operator'));
    expect(restart.code).toBe('adapter-missing');
    const update = await rejection(h.commands.update('fake-run', { memoryLimit: '2g' }, 'operator'));
    expect(update.code).toBe('adapter-missing');
  });

  it('purge with a wrong name → confirm-name', async () => {
    await h.insertInstance();
    const error = await rejection(h.commands.delete('plain-one', { purge: true, confirmName: 'nope' }, 'operator'));
    expect(error.code).toBe('confirm-name');
    expect(await h.ctx.instances.get('plain-one')).toBeDefined();
  });

  it('install twice → already-installed; restart when stopped → not-running', async () => {
    await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    await h.drive();
    expect((await rejection(h.commands.install('pal-one', 'operator'))).code).toBe('already-installed');
    expect((await rejection(h.commands.restart('pal-one', 'operator'))).code).toBe('not-running');
  });

  it('update to a taken port → port-conflict; its own port is not a conflict', async () => {
    await h.commands.create({ name: 'pal-one', adapterId: 'palworld' }, 'operator');
    await h.drive();
    h.runtime.addForeignPort(8300, 'udp', 'other');
    const error = await rejection(h.commands.update('pal-one', { ports: { game: 8300 } }, 'operator'));
    expect(error.code).toBe('port-conflict');
    const same = await h.commands.update('pal-one', { ports: { game: 8211 } }, 'operator');
    expect(same.ports[0]?.host).toBe(8211);
    const moved = await h.commands.update('pal-one', { ports: { game: 8301 }, memoryLimit: '6g' }, 'operator');
    expect(moved).toMatchObject({ memoryLimit: '6g', ports: [{ host: 8301 }] });
  });
});
