import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { cleanupAll, isOwnedDataDir, startCore, type CoreProcess } from './core-process.ts';

const coreId = (): string => `test-${randomBytes(4).toString('hex')}`;

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe('core-process helper', { timeout: 30_000 }, () => {
  it('refuses a Core id that does not match ^test-[a-z0-9]{8}$', async () => {
    await expect(startCore({ coreId: 'main' })).rejects.toThrow(/must match/);
    await expect(startCore({ coreId: 'test-BAD' })).rejects.toThrow(/must match/);
    await expect(startCore({ coreId: 'test-1234567' })).rejects.toThrow(/must match/);
  });

  it('kills the child when startup fails after spawn', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'gw-test-e2e-'));
    let pid: number | undefined;
    try {
      await expect(
        startCore({
          coreId: coreId(),
          dataDir,
          healthTimeoutMs: 0,
          onSpawn: (value) => {
            pid = value;
          },
        }),
      ).rejects.toThrow(/timed out waiting for Core .* health/);
      const childPid = pid;
      expect(childPid).toBeGreaterThan(0);
      if (childPid === undefined) throw new Error('the child pid was not captured');
      expect(() => process.kill(childPid, 0)).toThrow();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('ignores inherited GW_* variables and removes a data folder only when it is owned', async () => {
    expect(isOwnedDataDir(path.join(tmpdir(), 'gw-test-e2e-abc123'))).toBe(true);
    expect(isOwnedDataDir(path.join(tmpdir(), 'gw-test-other'))).toBe(false);
    expect(isOwnedDataDir('/gw-test-e2e-abc123')).toBe(false);

    const saved = {
      GW_LOG_LEVEL: process.env.GW_LOG_LEVEL,
      GW_ALLOW: process.env.GW_ALLOW,
      GW_CORE_ID: process.env.GW_CORE_ID,
      GW_DATA_DIR: process.env.GW_DATA_DIR,
    };
    process.env.GW_LOG_LEVEL = 'error';
    process.env.GW_ALLOW = '10.0.0.0/8';
    process.env.GW_CORE_ID = 'main';
    process.env.GW_DATA_DIR = '/nonexistent';
    const dataDir = mkdtempSync(path.join(tmpdir(), 'gw-test-other-'));
    let core: CoreProcess | undefined;
    try {
      core = await startCore({ coreId: coreId(), dataDir });
      expect(core.cookie.startsWith('gw_session=')).toBe(true);
      await core.stop();
      await cleanupAll([core]);
      core = undefined;
      expect(existsSync(dataDir)).toBe(true);
    } finally {
      if (core) await cleanupAll([core]).catch(() => undefined);
      for (const [key, value] of Object.entries(saved)) restoreEnv(key, value);
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
