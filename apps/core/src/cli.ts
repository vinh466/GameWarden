import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Kysely } from 'kysely';

import { AccessService, type AccessSettingsStore } from './app/access.ts';
import { ActivityLog } from './app/activity.ts';
import { EventBus } from './app/events.ts';
import type { Check, Doctor } from './app/ports.ts';
import { loadConfig, type Config } from './config.ts';
import { loadAdapters } from './infra/adapters.ts';
import { systemClock } from './infra/clock.ts';
import { CORE_ID_SETTING } from './infra/core-id-guard.ts';
import { createDockerClient } from './infra/docker/client.ts';
import { createDoctor, maxAdapterStopTimeout, systemHostInputs } from './infra/doctor.ts';
import { openDb } from './infra/db/db.ts';
import { migrateToLatest } from './infra/db/migrate.ts';
import { createInstanceStore } from './infra/db/repos/instances.ts';
import { createActivityStore } from './infra/db/repos/activity.ts';
import { createOperatorStore } from './infra/db/repos/operator.ts';
import { createSessionStore } from './infra/db/repos/sessions.ts';
import { deleteSetting, getSetting, setSetting } from './infra/db/repos/settings.ts';
import { createTokenStore } from './infra/db/repos/tokens.ts';
import type { DB } from './infra/db/schema.ts';
import { snapshotBeforeMigrate } from './infra/db/snapshot.ts';
import { randomId } from './infra/ids.ts';
import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from './infra/passwords.ts';

const USAGE = `Usage: gw <command>

Commands:
  version                                     Print version, revision and core id
  doctor                                      Check host settings and print a table
  token create --name <name> [--scope read]   Create a read-only API token and print it once
  token revoke <name>                         Revoke an API token by name
  operator reset-password                     Reset the Operator password and print the new password
  help                                        Show this help
`;

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export interface CliOptions {
  doctor?: (config: Config) => Doctor | Promise<Doctor>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withAccess<T>(
  config: Config,
  io: CliIo,
  fn: (access: AccessService, db: Kysely<DB>) => Promise<T>,
): Promise<T> {
  const dbFile = path.join(config.dataDir, 'core.db');
  const fileExisted = existsSync(dbFile);
  const database = openDb(dbFile);
  try {
    await snapshotBeforeMigrate(database, {
      dataDir: config.dataDir,
      version: config.version,
      fileExisted,
    });
    await migrateToLatest(database);
    const settings: AccessSettingsStore = {
      get: (key) => getSetting<string>(database, key),
      set: (key, value) => setSetting(database, key, value),
      delete: (key) => deleteSetting(database, key),
    };
    const activity = new ActivityLog({
      store: createActivityStore(database),
      events: new EventBus(),
      clock: systemClock,
      newId: randomId,
    });
    const access = new AccessService({
      stores: {
        operator: createOperatorStore(database),
        sessions: createSessionStore(database),
        tokens: createTokenStore(database),
        settings,
      },
      activity,
      crypto: {
        hashPassword,
        verifyPassword,
        sha256Hex,
        generateSetupToken,
        generateApiToken,
        generateSessionToken,
        generatePassword,
      },
      clock: systemClock,
      logger: {
        warn: (_fields, message) => io.stderr(`${message}\n`),
        error: (_fields, message) => io.stderr(`${message}\n`),
      },
      newId: randomId,
    });
    return await fn(access, database);
  } finally {
    await database.destroy();
  }
}

function parseCreateTokenArgs(args: string[]): { name: string; scope: string } | { error: string } {
  let name: string | undefined;
  let scope = 'read';
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (arg === '--name') {
      name = args[index + 1];
      if (!name) return { error: '--name requires a value' };
      index += 1;
    } else if (arg.startsWith('--name=')) {
      name = arg.slice('--name='.length);
      if (!name) return { error: '--name requires a value' };
    } else if (arg === '--scope') {
      scope = args[index + 1] ?? '';
      if (!scope) return { error: '--scope requires a value' };
      index += 1;
    } else if (arg.startsWith('--scope=')) {
      scope = arg.slice('--scope='.length);
      if (!scope) return { error: '--scope requires a value' };
    } else {
      return { error: `Unknown option: ${arg}` };
    }
  }
  if (!name) return { error: 'Missing --name <name>' };
  if (scope !== 'read') return { error: `Unsupported scope "${scope}"; only "read" is supported` };
  return { name, scope };
}

async function runTokenCommand(args: string[], io: CliIo): Promise<number> {
  const [subcommand, ...rest] = args;
  if (subcommand === 'create') {
    const parsed = parseCreateTokenArgs(rest);
    if ('error' in parsed) {
      io.stderr(`${parsed.error}\n\n${USAGE}`);
      return 2;
    }
    try {
      const config = loadConfig(process.env);
      const result = await withAccess(config, io, (access) => access.createToken({ name: parsed.name }));
      io.stdout(`${result.token}\n`);
      return 0;
    } catch (error) {
      io.stderr(`${errorMessage(error)}\n`);
      return 1;
    }
  }
  if (subcommand === 'revoke') {
    const name = rest[0];
    if (!name || rest.length > 1) {
      io.stderr(`Usage: gw token revoke <name>\n\n${USAGE}`);
      return 2;
    }
    try {
      const config = loadConfig(process.env);
      await withAccess(config, io, (access) => access.revokeTokenByName(name));
      return 0;
    } catch (error) {
      io.stderr(`${errorMessage(error)}\n`);
      return 1;
    }
  }
  io.stderr(`${subcommand === undefined ? '' : `Unknown token command: ${subcommand}\n`}\n${USAGE}`);
  return 2;
}

async function runOperatorCommand(args: string[], io: CliIo): Promise<number> {
  const [subcommand, ...rest] = args;
  if (subcommand === 'reset-password') {
    if (rest.length > 0) {
      io.stderr(`Usage: gw operator reset-password\n\n${USAGE}`);
      return 2;
    }
    try {
      const config = loadConfig(process.env);
      const result = await withAccess(config, io, (access) => access.resetPassword());
      io.stdout(`${result.password}\n`);
      return 0;
    } catch (error) {
      io.stderr(`${errorMessage(error)}\n`);
      return 1;
    }
  }
  io.stderr(`${subcommand === undefined ? '' : `Unknown operator command: ${subcommand}\n`}\n${USAGE}`);
  return 2;
}

export function formatDoctorTable(checks: Check[]): string {
  const header = ['ID', 'STATUS', 'DETAIL', 'FIX'];
  const rows = checks.map((entry) => [entry.id, entry.status, entry.detail, entry.fix ?? '']);
  const widths = header.map((title, index) => Math.max(title.length, ...rows.map((row) => row[index]?.length ?? 0)));
  const line = (cells: string[]) =>
    cells
      .map((cell, index) => cell.padEnd(widths[index] ?? 0))
      .join('  ')
      .trimEnd();
  return [line(header), ...rows.map(line)].join('\n') + '\n';
}

async function hostDoctorForConfig(config: Config): Promise<Doctor> {
  const { adapters } = await loadAdapters({
    builtinDir: config.adaptersDir,
    localDir: path.join(config.dataDir, 'adapters'),
  });
  return createDoctor({
    ...systemHostInputs,
    docker: createDockerClient({ socketPath: config.dockerSocket }),
    clock: systemClock,
    coreId: config.coreId,
    dataDir: config.dataDir,
    maxStopTimeoutSec: maxAdapterStopTimeout(adapters),
    storedCoreId: async () => {
      const file = path.join(config.dataDir, 'core.db');
      if (!existsSync(file)) return undefined;
      const database = openDb(file);
      try {
        return await getSetting<string>(database, CORE_ID_SETTING);
      } finally {
        await database.destroy();
      }
    },
    instanceIds: async () => {
      const file = path.join(config.dataDir, 'core.db');
      if (!existsSync(file)) return [];
      const database = openDb(file);
      try {
        return (await createInstanceStore(database, systemClock).list()).map((row) => row.id);
      } finally {
        await database.destroy();
      }
    },
  });
}

async function runDoctorCommand(args: string[], io: CliIo, options: CliOptions): Promise<number> {
  if (args.length > 0) {
    io.stderr(`Usage: gw doctor\n\n${USAGE}`);
    return 2;
  }
  try {
    const config = loadConfig(process.env);
    const doctor = options.doctor ? await options.doctor(config) : await hostDoctorForConfig(config);
    const checks = await doctor.run();
    io.stdout(formatDoctorTable(checks));
    return checks.some((entry) => entry.status === 'fail') ? 1 : 0;
  } catch (error) {
    io.stderr(`${errorMessage(error)}\n`);
    return 1;
  }
}

export async function runCli(argv: string[], io: CliIo, options: CliOptions = {}): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'version') {
    const config = loadConfig(process.env);
    io.stdout(`${config.version} ${config.revision} ${config.coreId}\n`);
    return 0;
  }
  if (command === 'doctor') {
    return runDoctorCommand(rest, io, options);
  }
  if (command === 'help') {
    io.stdout(USAGE);
    return 0;
  }
  if (command === 'token') {
    return runTokenCommand(rest, io);
  }
  if (command === 'operator') {
    return runOperatorCommand(rest, io);
  }
  io.stderr(`${command === undefined ? '' : `Unknown command: ${command}\n`}\n${USAGE}`);
  return 2;
}

if (import.meta.main) {
  try {
    process.exitCode = await runCli(process.argv.slice(2), {
      stdout: (text) => {
        process.stdout.write(text);
      },
      stderr: (text) => {
        process.stderr.write(text);
      },
    });
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
