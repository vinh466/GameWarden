import { z } from 'zod';
import { isValidTimeZone } from '@gamewarden/contracts';

const configSchema = z.object({
  GW_CORE_ID: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,19}$/, 'must match ^[a-z][a-z0-9-]{0,19}$')
    .default('main'),
  GW_DATA_DIR: z.string().min(1).default('/data'),
  GW_BIND: z.string().min(1).default('127.0.0.1'),
  GW_PORT: z.coerce.number().int().min(1).max(65535).default(8380),
  GW_ALLOW: z
    .string()
    .min(1)
    .default('127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7'),
  GW_PUBLIC_HOST: z.string().default(''),
  GW_GAME_BIND: z.string().min(1).default('0.0.0.0'),
  GW_TIME_ZONE: z.string().min(1).refine(isValidTimeZone, 'must be a valid IANA time zone').default('UTC'),
  GW_TEST_ANNOUNCE_WINDOW_MS: z.coerce.number().int().positive().optional(),
  GW_DEFAULT_MEMORY_LIMIT: z
    .string()
    .regex(/^(\d+[mg])?$/, 'must be empty or match ^\\d+[mg]$, such as 6g')
    .default(''),
  GW_AUTO_STOP_HOURS: z.coerce.number().min(0).default(0),
  GW_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  GW_DOCKER_SOCKET: z.string().min(1).default('/var/run/docker.sock'),
  GW_ADAPTERS_DIR: z.string().min(1).default('/app/adapters'),
  GW_VERSION: z.string().default('0.0.0-dev'),
  GW_REVISION: z.string().default('unknown'),
});

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Config {
  coreId: string;
  dataDir: string;
  bind: string;
  port: number;
  allow: string;
  publicHost: string;
  gameBind: string;
  timeZone: string;
  /** Tests only (`startCore`): shortens the restart announcement window. Do not set in production. */
  testAnnounceWindowMs?: number;
  defaultMemoryLimit: string;
  autoStopHours: number;
  logLevel: LogLevel;
  dockerSocket: string;
  adaptersDir: string;
  version: string;
  revision: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const name = issue.path.map(String).join('.') || 'config';
      return `${name}: ${issue.message}`;
    });
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }

  const parsed = result.data;
  return {
    coreId: parsed.GW_CORE_ID,
    dataDir: parsed.GW_DATA_DIR,
    bind: parsed.GW_BIND,
    port: parsed.GW_PORT,
    allow: parsed.GW_ALLOW,
    publicHost: parsed.GW_PUBLIC_HOST,
    gameBind: parsed.GW_GAME_BIND,
    timeZone: parsed.GW_TIME_ZONE,
    ...(parsed.GW_TEST_ANNOUNCE_WINDOW_MS === undefined
      ? {}
      : { testAnnounceWindowMs: parsed.GW_TEST_ANNOUNCE_WINDOW_MS }),
    defaultMemoryLimit: parsed.GW_DEFAULT_MEMORY_LIMIT,
    autoStopHours: parsed.GW_AUTO_STOP_HOURS,
    logLevel: parsed.GW_LOG_LEVEL,
    dockerSocket: parsed.GW_DOCKER_SOCKET,
    adaptersDir: parsed.GW_ADAPTERS_DIR,
    version: parsed.GW_VERSION,
    revision: parsed.GW_REVISION,
  };
}
