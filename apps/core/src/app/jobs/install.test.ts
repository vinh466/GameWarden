import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, type Harness } from '../../../test/app-harness.ts';
import { checkImageContract, UPDATE_CHECK_TIMEOUT_SEC } from './install.ts';

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

afterEach(async () => {
  await h.drive().catch(() => undefined);
  await h.close();
});

const CONTRACT_LABEL = 'io.github.vinh466.gamewarden.contract';
const FAKE_IMAGE = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0';

function withUpdateCheck(h: Harness): void {
  const base = h.ctx.adapters.get('fake-game');
  if (!base) throw new Error('fake-game adapter missing');
  const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
  entries.push(['fake-game', { ...base, commands: { updateCheck: ['gw-update-check'] } }]);
  h.ctx.adapters = new Map(entries);
}

const instanceOf = async (id: string) => {
  const instance = await h.ctx.instances.get(id);
  if (!instance) throw new Error(`no instance ${id}`);
  return instance;
};

describe('image contract label', () => {
  it('accepts 1 and 1.x; refuses a missing label and another major and names the value', () => {
    for (const labels of [null, {}]) {
      expect(() => checkImageContract(FAKE_IMAGE, labels)).toThrow(
        new RegExp(`missing contract label ${CONTRACT_LABEL}`),
      );
      try {
        checkImageContract(FAKE_IMAGE, labels);
      } catch (error) {
        expect(error).toMatchObject({ code: 'image-contract' });
      }
    }
    expect(() => checkImageContract(FAKE_IMAGE, { [CONTRACT_LABEL]: '1' })).not.toThrow();
    expect(() => checkImageContract(FAKE_IMAGE, { [CONTRACT_LABEL]: '1.4' })).not.toThrow();
    expect(() => checkImageContract(FAKE_IMAGE, { [CONTRACT_LABEL]: '01' })).not.toThrow();

    for (const value of ['2', '0', 'v1', '']) {
      expect(() => checkImageContract(FAKE_IMAGE, { [CONTRACT_LABEL]: value })).toThrow(
        new RegExp(`contract label ${CONTRACT_LABEL}="${value}"`),
      );
      try {
        checkImageContract(FAKE_IMAGE, { [CONTRACT_LABEL]: value });
      } catch (error) {
        expect(error).toMatchObject({ code: 'image-contract' });
      }
    }
  });

  it('install accepts label 1 and refuses label 2 before creating a container', async () => {
    h.runtime.setImageLabels(FAKE_IMAGE, { [CONTRACT_LABEL]: '1' });
    await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    expect((await h.ctx.jobs.list({ instanceId: 'fake-one' }))[0]?.state).toBe('succeeded');

    h.runtime.setImageLabels(FAKE_IMAGE, { [CONTRACT_LABEL]: '2' });
    const { jobId } = await h.commands.create(
      { name: 'fake-two', adapterId: 'fake-game', ports: { game: 27950 } },
      'operator',
    );
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'image-contract', attempt: 1 });
    expect(job?.errorMessage).toContain(`contract label ${CONTRACT_LABEL}="2"`);
    expect(h.runtime.calls.filter((call) => call.method === 'ensure' && call.args[0] === 'fake-two')).toHaveLength(0);
    expect(await h.ctx.instances.get('fake-two')).toMatchObject({ installedAt: null, state: 'not-installed' });
  });

  it('install refuses an image without the contract label before creating a container', async () => {
    h.runtime.setImageLabels(FAKE_IMAGE, {});
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'failed', errorCode: 'image-contract', attempt: 1 });
    expect(job?.errorMessage).toContain(`missing contract label ${CONTRACT_LABEL}`);
    expect(h.runtime.calls.filter((call) => call.method === 'ensure' && call.args[0] === 'fake-one')).toHaveLength(0);
    expect(await h.ctx.instances.get('fake-one')).toMatchObject({ installedAt: null, state: 'not-installed' });
  });
});

describe('install build-id', () => {
  it('parses installed from the JSON line on exit 0 and uses a 180 s timeout', async () => {
    withUpdateCheck(h);
    h.runtime.execResult('fake-one', ['gw-update-check'], {
      exitCode: 0,
      stdout: '{"installed":"123","available":"123"}\n',
      stderr: '',
    });
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    expect(await h.ctx.jobs.get(jobId)).toMatchObject({ state: 'succeeded' });
    expect((await instanceOf('fake-one')).buildId).toBe('123');
    const exec = h.runtime.calls.find((call) => call.method === 'exec');
    expect(exec?.args[2]).toMatchObject({ timeoutSec: UPDATE_CHECK_TIMEOUT_SEC });
    expect(UPDATE_CHECK_TIMEOUT_SEC).toBe(180);
  });

  it('accepts exit 10 and still stores the installed build id', async () => {
    withUpdateCheck(h);
    h.runtime.execResult('fake-one', ['gw-update-check'], {
      exitCode: 10,
      stdout: '{"installed":"123","available":"456"}\n',
      stderr: '',
    });
    const { jobId } = await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    expect(await h.ctx.jobs.get(jobId)).toMatchObject({ state: 'succeeded' });
    expect((await instanceOf('fake-one')).buildId).toBe('123');
  });

  it('a failed check warns and keeps the old build id without failing the install', async () => {
    withUpdateCheck(h);
    const warnings: Array<{ fields: Record<string, unknown>; message: string }> = [];
    h.ctx.logger = {
      warn: (fields, message) => warnings.push({ fields, message }),
      error: () => undefined,
    };
    await h.insertInstance({ id: 'fake-one', name: 'fake-one', buildId: '42', installedAt: null });
    h.runtime.execResult('fake-one', ['gw-update-check'], {
      exitCode: 1,
      stdout: '',
      stderr: 'UPDATE_ON_START=0 is off\n',
    });
    const { jobId } = await h.commands.install('fake-one', 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded', attempt: 1 });
    expect((await instanceOf('fake-one')).buildId).toBe('42');
    const log = job?.log.map((entry) => entry.line).join('\n') ?? '';
    expect(log).toContain('update check exited with code 1');
    expect(log).toContain('UPDATE_ON_START=0 is off');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('update check failed');
  });

  it('a timed-out exec warns and keeps the old build id without failing the install', async () => {
    withUpdateCheck(h);
    await h.insertInstance({ id: 'fake-one', name: 'fake-one', buildId: '42', installedAt: null });
    h.runtime.exec = () => Promise.reject(new Error('exec timed out after 180s'));
    const { jobId } = await h.commands.install('fake-one', 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded', attempt: 1 });
    expect((await instanceOf('fake-one')).buildId).toBe('42');
    expect(job?.log.map((entry) => entry.line).join('\n')).toContain('exec timed out after 180s');
  });

  it('output that is not the JSON line warns and keeps the old build id', async () => {
    withUpdateCheck(h);
    await h.insertInstance({ id: 'fake-one', name: 'fake-one', buildId: '42', installedAt: null });
    h.runtime.execResult('fake-one', ['gw-update-check'], {
      exitCode: 0,
      stdout: 'installed 123\nlatest 123\n',
      stderr: '',
    });
    const { jobId } = await h.commands.install('fake-one', 'operator');
    await h.drive();
    const job = await h.ctx.jobs.get(jobId);
    expect(job).toMatchObject({ state: 'succeeded' });
    expect((await instanceOf('fake-one')).buildId).toBe('42');
    expect(job?.log.map((entry) => entry.line).join('\n')).toContain('printed no installed build id');
  });

  it('skips the update check when the adapter has no commands', async () => {
    const base = h.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const entries: Array<[string, AdapterManifest]> = [...h.ctx.adapters];
    entries.push(['fake-game', { ...base, commands: undefined }]);
    h.ctx.adapters = new Map(entries);
    await h.commands.create({ name: 'fake-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    expect(h.runtime.calls.filter((call) => call.method === 'exec')).toHaveLength(0);
    expect((await instanceOf('fake-one')).buildId).toBeNull();
  });
});
