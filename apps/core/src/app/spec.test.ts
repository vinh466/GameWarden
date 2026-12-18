import type { AdapterManifest } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import { adapters } from '../../test/app-harness.ts';
import type { InstanceRecord } from './ports.ts';
import { buildSpec, imageRefOf, isPinnedImage, parseMemoryLimit } from './spec.ts';
import { validateSettings } from './settings.ts';

const palworld = adapters.get('palworld') as AdapterManifest;
const config = { gameBind: '10.0.0.5', defaultMemoryLimit: '' };

function instance(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    id: 'pal-one',
    name: 'pal-one',
    adapterId: 'palworld',
    imageRef: imageRefOf(palworld),
    desired: 'stopped',
    state: 'stopped',
    flags: [],
    ports: [{ name: 'game', host: 8300, container: 8211, protocol: 'udp' }],
    settings: validateSettings(palworld, { maxPlayers: 12, backupSaveData: false }),
    memoryLimit: null,
    installedAt: null,
    buildId: null,
    faultedReason: null,
    faultedAt: null,
    crashCount: 0,
    crashWindowStart: null,
    nextRestartAt: null,
    lastExitAt: null,
    lastExitCode: null,
    runningSince: null,
    lastStartedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

const secrets = { adminPassword: 'adminSecret0123', serverPassword: 'srv-pass-9' };

describe('buildSpec', () => {
  it('env order: adapter env, then settings, then secrets; booleans 1/0, numbers as text', () => {
    const spec = buildSpec(instance(), palworld, secrets, config);
    expect(Object.entries(spec.env)).toEqual([
      ['UPDATE_ON_START', '1'],
      ['SERVER_NAME', 'GameWarden Palworld'],
      ['SERVER_DESCRIPTION', ''],
      ['MAX_PLAYERS', '12'],
      ['CROSSPLAY_PLATFORMS', '(Steam)'],
      ['BACKUP_SAVE_DATA', '0'],
      ['ADMIN_PASSWORD', 'adminSecret0123'],
      ['SERVER_PASSWORD', 'srv-pass-9'],
    ]);
  });

  it('publishes ports on GW_GAME_BIND; volumes, image and stop timeout come from the adapter and instance', () => {
    const spec = buildSpec(instance(), palworld, secrets, config);
    expect(spec.ports).toEqual([{ host: 8300, container: 8211, protocol: 'udp', bindAddress: '10.0.0.5' }]);
    expect(spec.volumes).toEqual([
      { name: 'server', mountPath: '/opt/palworld' },
      { name: 'data', mountPath: '/data' },
    ]);
    expect(spec.image).toBe('ghcr.io/vinh466/gamewarden/palworld:0.2.0');
    expect(spec.stopTimeoutSec).toBe(150);
  });

  it('memory limit: instance, then adapter, then GW_DEFAULT_MEMORY_LIMIT, then none', () => {
    const withAdapterLimit = { ...palworld, resources: { ...palworld.resources, memoryLimit: '8g' } };
    const gib = 1024 ** 3;
    const defaults = { gameBind: '0.0.0.0', defaultMemoryLimit: '6g' };
    expect(buildSpec(instance({ memoryLimit: '3g' }), withAdapterLimit, secrets, defaults).memoryLimitBytes).toBe(
      3 * gib,
    );
    expect(buildSpec(instance(), withAdapterLimit, secrets, defaults).memoryLimitBytes).toBe(8 * gib);
    expect(buildSpec(instance(), palworld, secrets, defaults).memoryLimitBytes).toBe(6 * gib);
    expect(
      buildSpec(instance(), palworld, secrets, { gameBind: '0.0.0.0', defaultMemoryLimit: '' }).memoryLimitBytes,
    ).toBeNull();
  });

  it('the same inputs give the same spec; a changed setting changes it', () => {
    const a = buildSpec(instance(), palworld, secrets, config);
    expect(buildSpec(instance(), palworld, secrets, config)).toEqual(a);
    const b = buildSpec(instance({ settings: { ...instance().settings, maxPlayers: 13 } }), palworld, secrets, config);
    expect(b.env.MAX_PLAYERS).toBe('13');
  });
});

describe('helpers', () => {
  it('parseMemoryLimit', () => {
    expect(parseMemoryLimit('512m')).toBe(512 * 1024 ** 2);
    expect(parseMemoryLimit('2g')).toBe(2 * 1024 ** 3);
    expect(parseMemoryLimit('')).toBeNull();
    expect(parseMemoryLimit('lots')).toBeNull();
    expect(parseMemoryLimit(null)).toBeNull();
  });

  it('isPinnedImage: digest or a version other than latest and edge', () => {
    expect(isPinnedImage('repo/game@sha256:abc')).toBe(true);
    expect(isPinnedImage('repo/game:1.2.3')).toBe(true);
    expect(isPinnedImage('gamewarden-fake-game:test')).toBe(true);
    expect(isPinnedImage('repo/game:latest')).toBe(false);
    expect(isPinnedImage('repo/game:edge')).toBe(false);
    expect(isPinnedImage('repo/game')).toBe(false);
    expect(isPinnedImage('localhost:5000/game')).toBe(false);
  });

  it('imageRefOf uses the digest when the adapter pins one', () => {
    const pinned = { ...palworld, image: { repository: 'r/g', digest: 'sha256:abc' } };
    expect(imageRefOf(pinned)).toBe('r/g@sha256:abc');
  });
});

describe('validateSettings', () => {
  it('fills defaults', () => {
    expect(validateSettings(palworld, {})).toEqual({
      serverName: 'GameWarden Palworld',
      serverDescription: '',
      maxPlayers: 8,
      crossplayPlatforms: '(Steam)',
      backupSaveData: true,
    });
  });

  it('reports every bad key at settings.<key>', () => {
    try {
      validateSettings(palworld, { maxPlayers: 0, serverName: 'x'.repeat(65), backupSaveData: 'yes', bogus: 1 });
      expect.unreachable();
    } catch (error) {
      const issues = (error as { details: { issues: Array<{ path: string }> } }).details.issues;
      expect(issues.map((issue) => issue.path).sort()).toEqual([
        'settings.backupSaveData',
        'settings.bogus',
        'settings.maxPlayers',
        'settings.serverName',
      ]);
    }
  });

  it('enum options and required settings', () => {
    const adapter = {
      ...palworld,
      settings: [
        {
          key: 'mode',
          type: 'enum' as const,
          env: 'MODE',
          options: [{ value: 'easy', label: { en: 'Easy', vi: 'De' } }],
          required: true,
          label: { en: 'Mode', vi: 'Che do' },
        },
      ],
    };
    expect(validateSettings(adapter, { mode: 'easy' })).toEqual({ mode: 'easy' });
    expect(() => validateSettings(adapter, { mode: 'hard' })).toThrow(/settings\.mode/);
    expect(() => validateSettings(adapter, {})).toThrow(/settings\.mode/);
  });
});
