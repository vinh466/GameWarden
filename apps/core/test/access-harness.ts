import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';

import { AccessService, type AccessSettingsStore } from '../src/app/access.ts';
import { ActivityLog } from '../src/app/activity.ts';
import { EventBus } from '../src/app/events.ts';
import { buildServer } from '../src/api/server.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDb } from '../src/infra/db/db.ts';
import { migrateToLatest } from '../src/infra/db/migrate.ts';
import { createActivityStore } from '../src/infra/db/repos/activity.ts';
import { createOperatorStore } from '../src/infra/db/repos/operator.ts';
import { createSessionStore } from '../src/infra/db/repos/sessions.ts';
import { deleteSetting, getSetting, setSetting } from '../src/infra/db/repos/settings.ts';
import { createTokenStore } from '../src/infra/db/repos/tokens.ts';
import type { DB } from '../src/infra/db/schema.ts';
import { randomId } from '../src/infra/ids.ts';
import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../src/infra/passwords.ts';
import { FakeClock } from './fake-clock.ts';

const silentLogger: FastifyBaseLogger = {
  level: 'silent',
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  silent: () => undefined,
  child: () => silentLogger,
};

export interface CapturedLog {
  fields: Record<string, unknown>;
  message: string;
}

export interface AccessHarness {
  dir: string;
  db: Kysely<DB>;
  app: FastifyInstance;
  access: AccessService;
  clock: FakeClock;
  config: Config;
  logs: CapturedLog[];
  close(): Promise<void>;
}

export async function createAccessHarness(
  options: {
    env?: Record<string, string>;
    startAt?: Date;
    onVerify?: () => void;
  } = {},
): Promise<AccessHarness> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-access-'));
  const config = loadConfig({ GW_LOG_LEVEL: 'error', ...options.env });
  const clock = new FakeClock(options.startAt ?? new Date('2026-01-01T00:00:00.000Z'));
  const db = openDb(path.join(dir, 'core.db'));
  await migrateToLatest(db);
  const logs: CapturedLog[] = [];
  const events = new EventBus();
  const activity = new ActivityLog({
    store: createActivityStore(db),
    events,
    clock,
    newId: randomId,
  });
  const settings: AccessSettingsStore = {
    get: (key) => getSetting<string>(db, key),
    set: (key, value) => setSetting(db, key, value),
    delete: (key) => deleteSetting(db, key),
  };
  const access = new AccessService({
    stores: {
      operator: createOperatorStore(db),
      sessions: createSessionStore(db),
      tokens: createTokenStore(db),
      settings,
    },
    activity,
    crypto: {
      hashPassword,
      verifyPassword: async (password, hash) => {
        options.onVerify?.();
        return verifyPassword(password, hash);
      },
      sha256Hex,
      generateSetupToken,
      generateApiToken,
      generateSessionToken,
      generatePassword,
    },
    clock,
    logger: {
      warn: (fields, message) => {
        logs.push({ fields, message });
      },
      error: (fields, message) => {
        logs.push({ fields, message });
      },
    },
    newId: randomId,
  });
  const app = buildServer({ config, logger: silentLogger, access, allowUnconfigured: true });
  return {
    dir,
    db,
    app,
    access,
    clock,
    config,
    logs,
    async close() {
      await app.close();
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Runs first-run initialization and returns the setup token from the captured log. */
export async function initializeAndReadSetupToken(harness: AccessHarness): Promise<string> {
  await harness.access.initialize();
  const message = harness.logs.find((entry) => entry.message.startsWith('First-run setup token: '))?.message;
  if (!message) throw new Error('First-run setup token was not logged');
  return message.slice('First-run setup token: '.length);
}

export const TEST_USERNAME = 'operator';
export const TEST_PASSWORD = 'correct-horse-battery';

/** Completes first-run setup through the service and returns the session cookie value. */
export async function setupOperator(
  harness: AccessHarness,
): Promise<{ setupToken: string; username: string; password: string; sessionToken: string }> {
  const setupToken = await initializeAndReadSetupToken(harness);
  const result = await harness.access.setup({
    token: setupToken,
    username: TEST_USERNAME,
    password: TEST_PASSWORD,
  });
  return {
    setupToken,
    username: result.username,
    password: TEST_PASSWORD,
    sessionToken: result.sessionToken,
  };
}

export function sessionCookie(sessionToken: string): string {
  return `gw_session=${sessionToken}`;
}

export function cookieFromSetCookie(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) throw new Error('Set-Cookie header is missing');
  return raw;
}

export function cookieValueFromSetCookie(header: string | string[] | undefined): string {
  const raw = cookieFromSetCookie(header);
  return raw.split(';')[0] ?? '';
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function listActivity(harness: AccessHarness) {
  return createActivityStore(harness.db).list();
}

export function readSetting(harness: AccessHarness, key: string) {
  return getSetting<string>(harness.db, key);
}

export function readOperator(harness: AccessHarness) {
  return createOperatorStore(harness.db).get();
}

export function readSession(harness: AccessHarness, id: string) {
  return createSessionStore(harness.db).get(id);
}

export function passwordMatches(password: string, hash: string): Promise<boolean> {
  return verifyPassword(password, hash);
}

export function sessionIdFor(sessionToken: string): string {
  return sha256Hex(sessionToken);
}

export async function operatorCount(harness: AccessHarness): Promise<number> {
  const rows = await harness.db.selectFrom('operator').select('id').execute();
  return rows.length;
}

export async function sessionCount(harness: AccessHarness): Promise<number> {
  const rows = await harness.db.selectFrom('session').select('id').execute();
  return rows.length;
}
