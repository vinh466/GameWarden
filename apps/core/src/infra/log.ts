// Structured JSON logs (Fastify's pino) to stdout and an in-memory ring, redacted before both.
import type { FastifyLoggerOptions } from 'fastify';

import type { Config, LogLevel } from '../config.ts';
import { redact } from '../shared/redact.ts';

export const LOG_RING_SIZE = 2000;
export const MAX_RING_STRING_LENGTH = 4096;
const SETUP_TOKEN_PREFIX = 'First-run setup token: ';
const UNPARSEABLE_LINE = '{"level":50,"msg":"unparseable log line dropped"}';

const LEVEL_VALUES: Record<LogLevel, number> = {
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
};

export interface LogEntry {
  level: number;
  time?: number;
  msg?: string;
  instanceId?: string | null;
  jobId?: string | null;
  reqId?: string;
  actor?: string;
  [key: string]: unknown;
}

export interface LogQuery {
  instanceId?: string;
  jobId?: string;
  /** Minimum level: `warn` returns `warn` and `error` (and any higher level). */
  level?: LogLevel;
  limit?: number;
}

function truncateStrings(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_RING_STRING_LENGTH ? `${value.slice(0, MAX_RING_STRING_LENGTH)}…` : value;
  }
  if (Array.isArray(value)) return value.map(truncateStrings);
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) result[key] = truncateStrings(entry);
    return result;
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Last `LOG_RING_SIZE` redacted log entries, oldest first. */
export class LogRing {
  private entries: LogEntry[] = [];

  push(entry: LogEntry): void {
    this.entries.push(deepFreeze(truncateStrings(entry) as LogEntry));
    if (this.entries.length > LOG_RING_SIZE) {
      this.entries.splice(0, this.entries.length - LOG_RING_SIZE);
    }
  }

  /** Returns copies, so a caller cannot change or add to the stored entries. */
  query(filter: LogQuery = {}): LogEntry[] {
    const minimum = filter.level === undefined ? undefined : LEVEL_VALUES[filter.level];
    const matching = this.entries.filter(
      (entry) =>
        (filter.instanceId === undefined || entry.instanceId === filter.instanceId) &&
        (filter.jobId === undefined || entry.jobId === filter.jobId) &&
        (minimum === undefined || (typeof entry.level === 'number' && entry.level >= minimum)),
    );
    if (filter.limit === undefined) return structuredClone(matching);
    const limit = Math.max(0, Math.trunc(filter.limit));
    return limit === 0 ? [] : structuredClone(matching.slice(Math.max(0, matching.length - limit)));
  }
}

export interface CoreLogging {
  /** Pass directly as Fastify's `logger` option. */
  logger: FastifyLoggerOptions;
  logRing: LogRing;
}

function serializers(): NonNullable<FastifyLoggerOptions['serializers']> {
  return {
    req: (request) =>
      redact({
        method: request.method,
        url: request.url,
        host: request.host,
        remoteAddress: request.ip,
      }),
    res: (reply) => redact({ statusCode: reply.statusCode ?? 0 }),
    err: (error) =>
      redact({
        type: error.name,
        message: error.message,
        stack: error.stack ?? '',
        code: (error as Error & { code?: string }).code ?? '',
      }),
  };
}

export interface LoggerOptions {
  /** Tests capture stdout here instead of writing to the process. */
  write?: (text: string) => void;
  ring?: LogRing;
}

/** Fastify logger options whose stream redacts every parsed line, writes stdout and feeds the ring. */
export function createLogger(config: Pick<Config, 'logLevel'>, options: LoggerOptions = {}): CoreLogging {
  const ring = options.ring ?? new LogRing();
  const write = options.write ?? ((text: string) => process.stdout.write(text));

  const stream: NonNullable<FastifyLoggerOptions['stream']> = {
    write(line: string): void {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        // pino always writes JSON; fail closed rather than trying to redact an unparseable string.
        write(`${UNPARSEABLE_LINE}\n`);
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        write(`${UNPARSEABLE_LINE}\n`);
        return;
      }
      const rawMsg = (parsed as { msg?: unknown }).msg;
      // Check before redact(): a registered secret matching part of the message must not hide the token line.
      const isSetupToken = typeof rawMsg === 'string' && rawMsg.startsWith(SETUP_TOKEN_PREFIX);
      const entry = redact(parsed) as LogEntry;
      write(`${JSON.stringify(entry)}\n`);
      // A read token can read the ring through debug/logs (M3-03): the setup token stays stdout-only.
      if (isSetupToken) return;
      ring.push(entry);
    },
  };

  return {
    logger: {
      level: config.logLevel,
      stream,
      serializers: serializers(),
    },
    logRing: ring,
  };
}
