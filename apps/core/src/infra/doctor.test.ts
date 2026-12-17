import { describe, expect, it } from 'vitest';

import { FakeClock } from '../../test/fake-clock.ts';
import type { Check } from '../app/ports.ts';
import {
  CORE_LABEL,
  DOCKER_DROPIN_DIR,
  DOCKER_SOCKET_FIX,
  DOCKER_TIMEOUT_DETAIL,
  DOCKER_TIMEOUT_MS,
  LIVE_RESTORE_FIX,
  STOP_TIMEOUT_FIX,
  createDoctor,
  extractTimeoutStopSec,
  parseMemAvailableKb,
  parseTimeoutStopSec,
  runDoctor,
  type DoctorDeps,
} from './doctor.ts';
import type { ContainerSummary } from './docker/types.ts';

const GiB = 1024 ** 3;

function baseDeps(clock: FakeClock = new FakeClock()): DoctorDeps {
  return {
    docker: {
      ping: () => Promise.resolve(),
      version: () => Promise.resolve({ Version: '29.6.1', ApiVersion: '1.47', MinAPIVersion: '1.24' }),
      info: () =>
        Promise.resolve({
          ServerVersion: '29.6.1',
          ApiVersion: '1.47',
          LiveRestoreEnabled: false,
          DockerRootDir: '/var/lib/docker',
          MemTotal: 8 * GiB,
        }),
      listContainers: () => Promise.resolve([]),
      listVolumes: () => Promise.resolve([]),
    },
    instanceIds: () => Promise.resolve([]),
    clock,
    coreId: 'main',
    dataDir: '/data',
    maxStopTimeoutSec: 150,
    readMeminfo: () => Promise.resolve('MemTotal: 8388608 kB\nMemAvailable: 4194304 kB\n'),
    readDockerDropins: () =>
      Promise.resolve({
        kind: 'files',
        files: [{ name: 'gw-timeout.conf', text: '[Service]\nTimeoutStopSec=180\n' }],
      }),
    statfs: () => Promise.resolve({ bavail: 10 * 1024 * 1024, bsize: 1024 }),
  };
}

async function checkById(deps: DoctorDeps, id: string): Promise<Check> {
  const found = (await runDoctor(deps)).find((entry) => entry.id === id);
  if (!found) throw new Error(`missing check ${id}`);
  return found;
}

function container(name: string): ContainerSummary {
  return {
    Id: `id-${name}`,
    Names: [`/${name}`],
    Image: 'image:tag',
    State: 'running',
    Labels: { [CORE_LABEL]: 'main' },
    Ports: [],
  };
}

describe('core-id stored in the data folder (REQ-OPS-007)', () => {
  it('fail naming both ids when the stored id differs from GW_CORE_ID; ok when equal or not stored yet', async () => {
    const deps = baseDeps();
    deps.storedCoreId = () => Promise.resolve('dev');
    const result = await checkById(deps, 'core-id');
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('"dev"');
    expect(result.detail).toContain('"main"');
    deps.storedCoreId = () => Promise.resolve('main');
    expect((await checkById(deps, 'core-id')).status).toBe('ok');
    deps.storedCoreId = () => Promise.resolve(undefined);
    expect((await checkById(deps, 'core-id')).status).toBe('ok');
  });
});

describe('orphan-resources (REQ-OPS-007)', () => {
  const instanceLabel = 'io.github.vinh466.gamewarden.instance';

  it('fail names a container and a volume of this Core id whose instance has no row', async () => {
    const deps = baseDeps();
    deps.instanceIds = () => Promise.resolve(['kept']);
    deps.docker.listContainers = () =>
      Promise.resolve([
        { ...container('gw-main-kept'), Labels: { [CORE_LABEL]: 'main', [instanceLabel]: 'kept' } },
        { ...container('gw-main-lost'), Labels: { [CORE_LABEL]: 'main', [instanceLabel]: 'lost' } },
      ]);
    deps.docker.listVolumes = () =>
      Promise.resolve([{ name: 'gw-main-lost-data', labels: { [CORE_LABEL]: 'main', [instanceLabel]: 'lost' } }]);
    const result = await checkById(deps, 'orphan-resources');
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('container gw-main-lost');
    expect(result.detail).toContain('volume gw-main-lost-data');
    expect(result.detail).not.toContain('gw-main-kept');
    expect(result.detail).toContain('carry core main');
    expect(result.fix).toContain('docker volume rm gw-main-lost-data');
    expect(result.fix).toContain('docker rm gw-main-lost');
  });

  it('ok when every labelled resource has a row; warn when the instance list is unavailable', async () => {
    const deps = baseDeps();
    deps.instanceIds = () => Promise.resolve(['kept']);
    deps.docker.listContainers = () =>
      Promise.resolve([{ ...container('gw-main-kept'), Labels: { [CORE_LABEL]: 'main', [instanceLabel]: 'kept' } }]);
    expect((await checkById(deps, 'orphan-resources')).status).toBe('ok');
    delete deps.instanceIds;
    expect((await checkById(deps, 'orphan-resources')).status).toBe('warn');
  });
});

describe('runDoctor', () => {
  it('returns every check in the table order, all ok with safe inputs', async () => {
    const checks = await runDoctor(baseDeps());
    expect(checks.map((entry) => entry.id)).toEqual([
      'docker-api',
      'docker-socket',
      'live-restore',
      'docker-stop-timeout',
      'memory',
      'disk',
      'core-id',
      'orphan-resources',
    ]);
    expect(checks.every((entry) => entry.status === 'ok')).toBe(true);
  });

  it('docker-api: ok when API version is 1.47 or later', async () => {
    const deps = baseDeps();
    deps.docker.version = () => Promise.resolve({ Version: '29.6.1', ApiVersion: '1.52', MinAPIVersion: '1.24' });
    const result = await checkById(deps, 'docker-api');
    expect(result.status).toBe('ok');
    expect(result.detail).toContain('1.52');
  });

  it('docker-api: fail with the version when below 1.47', async () => {
    const deps = baseDeps();
    deps.docker.version = () => Promise.resolve({ Version: '28.0.4', ApiVersion: '1.46', MinAPIVersion: '1.24' });
    const result = await checkById(deps, 'docker-api');
    expect(result).toEqual({ id: 'docker-api', status: 'fail', detail: 'Docker Engine too old: 1.46' });
  });

  it('docker-socket: ok when ping works', async () => {
    const result = await checkById(baseDeps(), 'docker-socket');
    expect(result.status).toBe('ok');
  });

  it('docker-socket: fail with the error and the DOCKER_GID fix', async () => {
    const deps = baseDeps();
    deps.docker.ping = () => Promise.reject(new Error('connect ENOENT /var/run/docker.sock'));
    const result = await checkById(deps, 'docker-socket');
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('connect ENOENT /var/run/docker.sock');
    expect(result.fix).toBe(DOCKER_SOCKET_FIX);
  });

  it('live-restore: ok when LiveRestoreEnabled is false', async () => {
    const result = await checkById(baseDeps(), 'live-restore');
    expect(result.status).toBe('ok');
  });

  it('live-restore: fail with the fix when LiveRestoreEnabled is true', async () => {
    const deps = baseDeps();
    deps.docker.info = () =>
      Promise.resolve({
        ServerVersion: '29.6.1',
        ApiVersion: '1.47',
        LiveRestoreEnabled: true,
        DockerRootDir: '/var/lib/docker',
        MemTotal: 8 * GiB,
      });
    const result = await checkById(deps, 'live-restore');
    expect(result.status).toBe('fail');
    expect(result.fix).toBe(LIVE_RESTORE_FIX);
    expect(result.fix).toContain('"live-restore": false');
    expect(result.fix).toContain('/etc/docker/daemon.json');
  });

  it('docker-stop-timeout: TimeoutStopSec=180 with stop timeout 150 is ok', async () => {
    const result = await checkById(baseDeps(), 'docker-stop-timeout');
    expect(result.status).toBe('ok');
  });

  it('docker-stop-timeout: TimeoutStopSec=90s is fail with the drop-in fix', async () => {
    const deps = baseDeps();
    deps.readDockerDropins = () =>
      Promise.resolve({
        kind: 'files',
        files: [{ name: 'gw-timeout.conf', text: '[Service]\nTimeoutStopSec=90s\n' }],
      });
    const result = await checkById(deps, 'docker-stop-timeout');
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('90s');
    expect(result.fix).toBe(STOP_TIMEOUT_FIX);
    expect(result.fix).toContain('images/palworld/extras/systemd/docker-timeout.conf');
  });

  it('docker-stop-timeout: TimeoutStopSec=3min is parsed as 180 and ok', async () => {
    const deps = baseDeps();
    deps.readDockerDropins = () =>
      Promise.resolve({
        kind: 'files',
        files: [{ name: 'gw-timeout.conf', text: '[Service]\nTimeoutStopSec=3min\n' }],
      });
    const result = await checkById(deps, 'docker-stop-timeout');
    expect(result.status).toBe('ok');
    expect(result.detail).toContain('180s');
  });

  it('docker-stop-timeout: warns unknown when the drop-in folder is missing', async () => {
    const deps = baseDeps();
    deps.readDockerDropins = () => Promise.resolve({ kind: 'missing' });
    const result = await checkById(deps, 'docker-stop-timeout');
    expect(result.status).toBe('warn');
    expect(result.detail.toLowerCase()).toContain('unknown');
    expect(result.detail).toContain(DOCKER_DROPIN_DIR);
  });

  it('docker-stop-timeout: the last TimeoutStopSec in file-name order wins across two files', async () => {
    const deps = baseDeps();
    deps.readDockerDropins = () =>
      Promise.resolve({
        kind: 'files',
        files: [
          { name: '20-gw.conf', text: '[Service]\nTimeoutStopSec=90s\n' },
          { name: '10-old.conf', text: '[Service]\nTimeoutStopSec=180\n' },
        ],
      });
    const result = await checkById(deps, 'docker-stop-timeout');
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('90s');
  });

  it('memory: ok when MemAvailable is at least 2 GiB', async () => {
    const deps = baseDeps();
    deps.readMeminfo = () => Promise.resolve('MemTotal: 8388608 kB\nMemAvailable: 2097152 kB\n');
    const result = await checkById(deps, 'memory');
    expect(result.status).toBe('ok');
    expect(result.detail).toContain('2.0 GiB');
  });

  it('memory: warn with the amount below 2 GiB', async () => {
    const deps = baseDeps();
    deps.readMeminfo = () => Promise.resolve('MemTotal: 8388608 kB\nMemAvailable: 1572864 kB\n');
    const result = await checkById(deps, 'memory');
    expect(result.status).toBe('warn');
    expect(result.detail).toContain('1.5 GiB');
  });

  it('disk: ok when GW_DATA_DIR has at least 5 GiB free', async () => {
    const deps = baseDeps();
    deps.statfs = () => Promise.resolve({ bavail: 5 * 1024 * 1024, bsize: 1024 });
    const result = await checkById(deps, 'disk');
    expect(result.status).toBe('ok');
    expect(result.detail).toContain('5.0 GiB');
  });

  it('disk: warn with the amount below 5 GiB', async () => {
    const deps = baseDeps();
    deps.statfs = () => Promise.resolve({ bavail: 2 * 1024 * 1024, bsize: 1024 });
    const result = await checkById(deps, 'disk');
    expect(result.status).toBe('warn');
    expect(result.detail).toContain('2.0 GiB');
  });

  it('core-id: ok when every container labelled with the core id is named gw-<coreId>-…', async () => {
    const deps = baseDeps();
    const seen: Array<Record<string, string>> = [];
    deps.docker.listContainers = (opts) => {
      seen.push(opts.labels);
      return Promise.resolve([container('gw-main-palworld')]);
    };
    const result = await checkById(deps, 'core-id');
    expect(result.status).toBe('ok');
    expect(seen).toContainEqual({ [CORE_LABEL]: 'main' });
  });

  it('core-id: warn when a container with the core id label has another name', async () => {
    const deps = baseDeps();
    deps.docker.listContainers = () => Promise.resolve([container('gw-dev-palworld')]);
    const result = await checkById(deps, 'core-id');
    expect(result.status).toBe('warn');
    expect(result.detail).toContain('gw-dev-palworld');
    expect(result.detail).toContain('two Cores may share an id');
  });

  it('createDoctor implements the Doctor port with the same checks', async () => {
    const checks = await createDoctor(baseDeps()).run();
    expect(checks).toHaveLength(8);
    expect(checks.map((entry) => entry.id)).toContain('docker-stop-timeout');
  });

  it('every Docker call times out as a fail check after 5 s', async () => {
    const clock = new FakeClock();
    const deps = baseDeps(clock);
    const never = (): Promise<never> => new Promise<never>(() => undefined);
    deps.docker.ping = never;
    deps.docker.version = never;
    deps.docker.info = never;
    deps.docker.listContainers = never;
    deps.docker.listVolumes = never;

    const pending = runDoctor(deps);
    clock.advance(DOCKER_TIMEOUT_MS);
    const checks = await pending;

    for (const id of ['docker-api', 'docker-socket', 'live-restore', 'core-id', 'orphan-resources']) {
      const result = checks.find((entry) => entry.id === id);
      expect(result?.status).toBe('fail');
      expect(result?.detail).toBe(DOCKER_TIMEOUT_DETAIL);
    }
    expect(DOCKER_TIMEOUT_DETAIL).toBe('Docker did not answer in 5 s');
  });
});

describe('systemd TimeoutStopSec parsing', () => {
  it('parses bare seconds and s suffixes', () => {
    expect(parseTimeoutStopSec('180')).toBe(180);
    expect(parseTimeoutStopSec('180s')).toBe(180);
  });

  it('parses minutes and combined spans', () => {
    expect(parseTimeoutStopSec('3min')).toBe(180);
    expect(parseTimeoutStopSec('2min 30s')).toBe(150);
  });

  it('parses infinity as unlimited', () => {
    expect(parseTimeoutStopSec('infinity')).toBe(Number.POSITIVE_INFINITY);
  });

  it('rejects an empty or unknown span', () => {
    expect(parseTimeoutStopSec('')).toBeNull();
    expect(parseTimeoutStopSec('soon')).toBeNull();
  });

  it('extracts the last TimeoutStopSec from a drop-in, ignoring comments', () => {
    const text = '# TimeoutStopSec=30\n[Service]\nTimeoutStopSec=90\nTimeoutStopSec=180\n';
    expect(extractTimeoutStopSec(text)).toBe('180');
  });

  it('reads MemAvailable from /proc/meminfo', () => {
    expect(parseMemAvailableKb('MemTotal: 100 kB\nMemAvailable: 2048 kB\n')).toBe(2048);
    expect(parseMemAvailableKb('MemTotal: 100 kB\n')).toBeNull();
  });
});
