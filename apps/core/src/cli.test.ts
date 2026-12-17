import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import type { Check } from './app/ports.ts';
import { runCli } from './cli.ts';
import { openDb } from './infra/db/db.ts';
import { migrateToLatest } from './infra/db/migrate.ts';
import { createActivityStore } from './infra/db/repos/activity.ts';
import { createOperatorStore } from './infra/db/repos/operator.ts';
import { createSessionStore } from './infra/db/repos/sessions.ts';
import { createTokenStore } from './infra/db/repos/tokens.ts';
import { hashPassword, sha256Hex, verifyPassword } from './infra/passwords.ts';

function captureIo() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (text: string) => {
        stdout += text;
      },
      stderr: (text: string) => {
        stderr += text;
      },
    },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-cli-'));

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('gw CLI', () => {
  it('version prints three fields', async () => {
    vi.stubEnv('GW_CORE_ID', 'local');
    vi.stubEnv('GW_VERSION', '1.2.3');
    vi.stubEnv('GW_REVISION', 'abc1234');
    const captured = captureIo();

    const code = await runCli(['version'], captured.io);

    expect(code).toBe(0);
    expect(captured.stdout()).toBe('1.2.3 abc1234 local\n');
    expect(captured.stderr()).toBe('');
  });

  it('an unknown command exits 2', async () => {
    const captured = captureIo();

    const code = await runCli(['nope'], captured.io);

    expect(code).toBe(2);
    expect(captured.stdout()).toBe('');
    expect(captured.stderr()).toContain('Usage: gw <command>');
  });

  it('token create prints a read token once and token revoke revokes it', async () => {
    const dataDir = path.join(dir, 'token-create');
    vi.stubEnv('GW_DATA_DIR', dataDir);
    const captured = captureIo();

    const code = await runCli(['token', 'create', '--name', 'agent', '--scope', 'read'], captured.io);

    expect(code).toBe(0);
    expect(captured.stderr()).toBe('');
    const token = captured.stdout().trim();
    expect(token).toMatch(/^gw_[A-Za-z0-9]{32}$/);

    const database = openDb(path.join(dataDir, 'core.db'));
    try {
      const stored = await createTokenStore(database).getByName('agent');
      expect(stored?.scope).toBe('read');
      expect(stored?.tokenHash).toBe(sha256Hex(token));
      expect(stored?.revokedAt).toBeNull();
      const rows = await createActivityStore(database).list();
      expect(rows.some((row) => row.action === 'token.created')).toBe(true);
    } finally {
      await database.destroy();
    }

    const revokeCaptured = captureIo();
    expect(await runCli(['token', 'revoke', 'agent'], revokeCaptured.io)).toBe(0);
    expect(revokeCaptured.stderr()).toBe('');

    const reopened = openDb(path.join(dataDir, 'core.db'));
    try {
      const revoked = await createTokenStore(reopened).getByName('agent');
      expect(revoked?.revokedAt).not.toBeNull();
      const rows = await createActivityStore(reopened).list();
      expect(rows.some((row) => row.action === 'token.revoked')).toBe(true);
    } finally {
      await reopened.destroy();
    }

    const missing = captureIo();
    expect(await runCli(['token', 'revoke', 'agent'], missing.io)).toBe(1);
    expect(missing.stderr()).toContain('not found');
  });

  it('rejects a scope other than read', async () => {
    vi.stubEnv('GW_DATA_DIR', path.join(dir, 'bad-scope'));
    const captured = captureIo();

    const code = await runCli(['token', 'create', '--name', 'agent', '--scope', 'dev'], captured.io);

    expect(code).toBe(2);
    expect(captured.stderr()).toContain('only "read" is supported');
  });

  it('doctor prints a table and exits 0 when no check fails', async () => {
    const captured = captureIo();
    const checks: Check[] = [
      { id: 'docker-api', status: 'ok', detail: 'Docker Engine API 1.47' },
      { id: 'memory', status: 'warn', detail: '1.5 GiB available' },
    ];

    const code = await runCli(['doctor'], captured.io, {
      doctor: () => ({ run: () => Promise.resolve(checks) }),
    });

    expect(code).toBe(0);
    expect(captured.stderr()).toBe('');
    const lines = captured.stdout().trimEnd().split('\n');
    expect(lines[0]).toMatch(/^ID\s+STATUS\s+DETAIL\s+FIX$/);
    expect(lines[1]).toContain('docker-api');
    expect(lines[1]).toContain('ok');
    expect(lines[2]).toContain('memory');
    expect(lines[2]).toContain('warn');
    expect(lines[2]).toContain('1.5 GiB available');
  });

  it('doctor prints fixes and exits 1 when any check fails', async () => {
    const captured = captureIo();
    const checks: Check[] = [
      {
        id: 'live-restore',
        status: 'fail',
        detail: 'live-restore is on',
        fix: 'set "live-restore": false in /etc/docker/daemon.json, restart Docker',
      },
    ];

    const code = await runCli(['doctor'], captured.io, {
      doctor: () => ({ run: () => Promise.resolve(checks) }),
    });

    expect(code).toBe(1);
    expect(captured.stderr()).toBe('');
    expect(captured.stdout()).toContain('live-restore');
    expect(captured.stdout()).toContain('/etc/docker/daemon.json');
  });

  it('doctor rejects extra arguments with usage on stderr', async () => {
    const captured = captureIo();

    const code = await runCli(['doctor', 'extra'], captured.io);

    expect(code).toBe(2);
    expect(captured.stdout()).toBe('');
    expect(captured.stderr()).toContain('Usage: gw doctor');
  });

  it('operator reset-password prints a new 20-character password and deletes all sessions', async () => {
    const dataDir = path.join(dir, 'reset-password');
    vi.stubEnv('GW_DATA_DIR', dataDir);
    const database = openDb(path.join(dataDir, 'core.db'));
    await migrateToLatest(database);
    const oldPassword = 'old-password-12345';
    await createOperatorStore(database).create({
      id: 'op1',
      username: 'operator',
      passwordHash: await hashPassword(oldPassword),
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const sessions = createSessionStore(database);
    for (const id of ['s1', 's2']) {
      await sessions.insert({
        id,
        operatorId: 'op1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        expiresAt: new Date('2026-01-15T00:00:00.000Z'),
        lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      });
    }
    await database.destroy();

    const captured = captureIo();
    const code = await runCli(['operator', 'reset-password'], captured.io);

    expect(code).toBe(0);
    expect(captured.stderr()).toBe('');
    const password = captured.stdout().trim();
    expect(password).toMatch(/^[A-Za-z0-9]{20}$/);

    const reopened = openDb(path.join(dataDir, 'core.db'));
    try {
      const operator = await createOperatorStore(reopened).get();
      expect(await verifyPassword(password, operator?.passwordHash ?? '')).toBe(true);
      expect(await verifyPassword(oldPassword, operator?.passwordHash ?? '')).toBe(false);
      const sessionStore = createSessionStore(reopened);
      expect(await sessionStore.get('s1')).toBeUndefined();
      expect(await sessionStore.get('s2')).toBeUndefined();
    } finally {
      await reopened.destroy();
    }
  });
});
