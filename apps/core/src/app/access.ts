import type { TokenScope } from '@gamewarden/contracts';

import { AppError } from './errors.ts';
import type { ActivityLog } from './activity.ts';
import type { Clock, Logger } from './ports.ts';

export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const SESSION_LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;
export const TOKEN_LAST_USED_INTERVAL_MS = 60 * 1000;
export const LOGIN_THROTTLE_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_THROTTLE_MAX_FAILURES = 5;
export const LOGIN_THROTTLE_MAX_ENTRIES = 10_000;
export const SETUP_TOKEN_SETTING = 'setup_token';

export interface OperatorRecord {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: Date;
}

export interface OperatorStore {
  /** The single Operator in the MVP, if one has been created. */
  get(): Promise<OperatorRecord | undefined>;
  getById(id: string): Promise<OperatorRecord | undefined>;
  create(operator: OperatorRecord): Promise<void>;
  /**
   * In one transaction: if no Operator exists, deletes the setup-token setting and inserts the Operator. Returns
   * false when an Operator already exists.
   */
  createFirst(operator: OperatorRecord, setupTokenKey: string): Promise<boolean>;
  updatePassword(id: string, passwordHash: string): Promise<void>;
}

export interface SessionRecord {
  /** SHA-256 hex of the session cookie value. */
  id: string;
  operatorId: string;
  createdAt: Date;
  expiresAt: Date;
  lastSeenAt: Date;
}

export interface SessionStore {
  insert(session: SessionRecord): Promise<void>;
  get(id: string): Promise<SessionRecord | undefined>;
  touch(id: string, lastSeenAt: Date, expiresAt: Date): Promise<void>;
  delete(id: string): Promise<void>;
  deleteAll(): Promise<void>;
}

export interface TokenRecord {
  id: string;
  name: string;
  scope: TokenScope;
  /** SHA-256 hex of the token value. */
  tokenHash: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface TokenSummary {
  id: string;
  name: string;
  scope: TokenScope;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface TokenStore {
  insert(token: TokenRecord): Promise<void>;
  getById(id: string): Promise<TokenRecord | undefined>;
  getByName(name: string): Promise<TokenRecord | undefined>;
  getByHash(tokenHash: string): Promise<TokenRecord | undefined>;
  list(): Promise<TokenRecord[]>;
  touchLastUsed(id: string, at: Date): Promise<void>;
  revoke(id: string, at: Date): Promise<void>;
}

export interface AccessSettingsStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AccessStores {
  operator: OperatorStore;
  sessions: SessionStore;
  tokens: TokenStore;
  settings: AccessSettingsStore;
}

export interface AccessCrypto {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, hash: string): Promise<boolean>;
  sha256Hex(value: string): string;
  generateSetupToken(): string;
  generateApiToken(): string;
  generateSessionToken(): string;
  generatePassword(): string;
}

export interface AccessDeps {
  stores: AccessStores;
  activity: ActivityLog;
  crypto: AccessCrypto;
  clock: Clock;
  logger: Logger;
  newId: () => string;
}

export interface SessionIdentity {
  operatorId: string;
  username: string;
  /** True when this request extended the sliding expiry and wrote `last_seen_at`. */
  renewed: boolean;
}

export interface TokenIdentity {
  id: string;
  name: string;
  scope: TokenScope;
}

interface LoginFailures {
  failures: number;
  firstFailedAtMs: number;
}

function parseIPv6Groups(address: string): number[] | undefined {
  const halves = address.split('::');
  if (halves.length > 2) return undefined;
  const parseSide = (side: string): number[] | undefined => {
    if (side === '') return [];
    const groups = side.split(':');
    const words: number[] = [];
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index] ?? '';
      if (group.includes('.')) {
        if (index !== groups.length - 1) return undefined;
        const octets = group.split('.');
        if (octets.length !== 4) return undefined;
        const values = octets.map((octet) => (/^\d+$/.test(octet) ? Number(octet) : Number.NaN));
        if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return undefined;
        words.push(((values[0] ?? 0) << 8) | (values[1] ?? 0), ((values[2] ?? 0) << 8) | (values[3] ?? 0));
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined;
        words.push(Number.parseInt(group, 16));
      }
    }
    return words;
  };
  const left = parseSide(halves[0] ?? '');
  if (!left) return undefined;
  if (halves.length === 1) return left.length === 8 ? left : undefined;
  const right = parseSide(halves[1] ?? '');
  if (!right) return undefined;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return undefined;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

/** Throttle key for a client address: IPv4 as-is, IPv4-mapped IPv6 as its IPv4 address, IPv6 as its /64 prefix. */
export function throttleKey(clientAddress: string): string {
  const lower = clientAddress.trim().toLowerCase();
  if (!lower.includes(':')) return lower;
  const words = parseIPv6Groups(lower);
  if (!words) return lower;
  if (words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0xffff) {
    const high = words[6] ?? 0;
    const low = words[7] ?? 0;
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  }
  return `${words
    .slice(0, 4)
    .map((word) => word.toString(16))
    .join(':')}/64`;
}

export interface LoginThrottleOptions {
  windowMs?: number;
  maxFailures?: number;
  maxEntries?: number;
}

/** In-memory per-address login failure counter; an attempt is counted before the async password check. */
export class LoginThrottle {
  private readonly entries = new Map<string, LoginFailures>();
  private readonly windowMs: number;
  private readonly maxFailures: number;
  private readonly maxEntries: number;

  constructor(options: LoginThrottleOptions = {}) {
    this.windowMs = options.windowMs ?? LOGIN_THROTTLE_WINDOW_MS;
    this.maxFailures = options.maxFailures ?? LOGIN_THROTTLE_MAX_FAILURES;
    this.maxEntries = options.maxEntries ?? LOGIN_THROTTLE_MAX_ENTRIES;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Counts an attempt as a failure unless the caller later calls `clear` after a successful login. */
  reserve(clientAddress: string, now: Date): void {
    const nowMs = now.getTime();
    this.sweep(nowMs);
    const key = throttleKey(clientAddress);
    const state = this.entries.get(key);
    if (state) {
      if (state.failures >= this.maxFailures) {
        const elapsed = nowMs - state.firstFailedAtMs;
        const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - elapsed) / 1000));
        throw new AppError('too-many-attempts', `Too many failed login attempts; retry in ${retryAfterSec} seconds`, {
          retryAfterSec,
        });
      }
      state.failures += 1;
      return;
    }
    this.entries.set(key, { failures: 1, firstFailedAtMs: nowMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(clientAddress: string): void {
    this.entries.delete(throttleKey(clientAddress));
  }

  private sweep(nowMs: number): void {
    for (const [key, state] of this.entries) {
      if (nowMs - state.firstFailedAtMs >= this.windowMs) {
        this.entries.delete(key);
      }
    }
  }
}

function toTokenSummary(token: TokenRecord): TokenSummary {
  return {
    id: token.id,
    name: token.name,
    scope: token.scope,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
    revokedAt: token.revokedAt,
  };
}

export class AccessService {
  private readonly deps: AccessDeps;
  private readonly throttle = new LoginThrottle();
  private setupQueue: Promise<void> = Promise.resolve();

  constructor(deps: AccessDeps) {
    this.deps = deps;
  }

  /** First run: create and log the one-time setup token when no Operator exists yet. */
  async initialize(): Promise<void> {
    const existing = await this.deps.stores.operator.get();
    if (existing) {
      if ((await this.deps.stores.settings.get(SETUP_TOKEN_SETTING)) !== undefined) {
        await this.deps.stores.settings.delete(SETUP_TOKEN_SETTING);
      }
      return;
    }
    const token = this.deps.crypto.generateSetupToken();
    const hash = await this.deps.crypto.hashPassword(token);
    await this.deps.stores.settings.set(SETUP_TOKEN_SETTING, hash);
    this.deps.logger.warn({}, `First-run setup token: ${token}`);
  }

  async setupNeeded(): Promise<boolean> {
    return (await this.deps.stores.operator.get()) === undefined;
  }

  async setup(input: {
    token: string;
    username: string;
    password: string;
  }): Promise<{ username: string; sessionToken: string }> {
    if (input.username.length < 3 || input.username.length > 32) {
      throw new AppError('invalid', 'Username must be between 3 and 32 characters');
    }
    if (input.password.length < 12) {
      throw new AppError('invalid', 'Password must be at least 12 characters');
    }
    return this.withSetupLock(async () => {
      if ((await this.deps.stores.operator.get()) !== undefined) {
        throw new AppError('setup-done', 'Setup has already been completed');
      }
      const storedHash = await this.deps.stores.settings.get(SETUP_TOKEN_SETTING);
      if (storedHash === undefined) {
        throw new AppError('unauthenticated', 'Invalid setup token');
      }
      const tokenOk = await this.deps.crypto.verifyPassword(input.token, storedHash);
      if (!tokenOk) {
        throw new AppError('unauthenticated', 'Invalid setup token');
      }

      const now = this.deps.clock.now();
      const operator: OperatorRecord = {
        id: this.deps.newId(),
        username: input.username,
        passwordHash: await this.deps.crypto.hashPassword(input.password),
        createdAt: now,
      };
      const created = await this.deps.stores.operator.createFirst(operator, SETUP_TOKEN_SETTING);
      if (!created) {
        throw new AppError('setup-done', 'Setup has already been completed');
      }
      const sessionToken = await this.createSession(operator.id, now);
      return { username: operator.username, sessionToken };
    });
  }

  async login(input: {
    username: string;
    password: string;
    clientAddress: string;
  }): Promise<{ username: string; sessionToken: string }> {
    const now = this.deps.clock.now();
    this.throttle.reserve(input.clientAddress, now);

    const operator = await this.deps.stores.operator.get();
    let passwordOk = false;
    if (operator) {
      passwordOk = await this.deps.crypto.verifyPassword(input.password, operator.passwordHash);
    }
    if (!operator || operator.username !== input.username || !passwordOk) {
      await this.deps.activity.record({
        actor: 'operator',
        action: 'operator.login-failed',
        result: 'failed',
        details: { username: input.username, client: input.clientAddress },
      });
      throw new AppError('unauthenticated', 'Invalid username or password');
    }

    this.throttle.clear(input.clientAddress);
    const sessionToken = await this.createSession(operator.id, now);
    await this.deps.activity.record({
      actor: 'operator',
      action: 'operator.login',
      result: 'ok',
      details: { client: input.clientAddress },
    });
    return { username: operator.username, sessionToken };
  }

  async authenticateSession(sessionToken: string | undefined): Promise<SessionIdentity | undefined> {
    if (!sessionToken) return undefined;
    const id = this.deps.crypto.sha256Hex(sessionToken);
    const session = await this.deps.stores.sessions.get(id);
    if (!session) return undefined;
    const now = this.deps.clock.now();
    if (session.expiresAt.getTime() <= now.getTime()) {
      await this.deps.stores.sessions.delete(id);
      return undefined;
    }
    const operator = await this.deps.stores.operator.getById(session.operatorId);
    if (!operator) {
      await this.deps.stores.sessions.delete(id);
      return undefined;
    }
    let renewed = false;
    if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_LAST_SEEN_INTERVAL_MS) {
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
      await this.deps.stores.sessions.touch(id, now, expiresAt);
      renewed = true;
    }
    return { operatorId: operator.id, username: operator.username, renewed };
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (!sessionToken) return;
    await this.deps.stores.sessions.delete(this.deps.crypto.sha256Hex(sessionToken));
  }

  async authenticateToken(tokenValue: string): Promise<TokenIdentity | undefined> {
    if (!tokenValue.startsWith('gw_')) return undefined;
    const token = await this.deps.stores.tokens.getByHash(this.deps.crypto.sha256Hex(tokenValue));
    if (!token || token.revokedAt !== null) return undefined;
    if (token.scope !== 'read') return undefined;
    const now = this.deps.clock.now();
    if (token.lastUsedAt === null || now.getTime() - token.lastUsedAt.getTime() >= TOKEN_LAST_USED_INTERVAL_MS) {
      await this.deps.stores.tokens.touchLastUsed(token.id, now);
    }
    return { id: token.id, name: token.name, scope: token.scope };
  }

  async listTokens(): Promise<TokenSummary[]> {
    return (await this.deps.stores.tokens.list()).map(toTokenSummary);
  }

  async createToken(input: { name: string; scope?: TokenScope }): Promise<{ token: string; summary: TokenSummary }> {
    if (input.name.length === 0) {
      throw new AppError('invalid', 'Token name is required');
    }
    const scope = input.scope ?? 'read';
    if (scope !== 'read') {
      throw new AppError('invalid', 'Only the read scope is supported');
    }
    if ((await this.deps.stores.tokens.getByName(input.name)) !== undefined) {
      throw new AppError('name-taken', `Token "${input.name}" already exists`);
    }
    const tokenValue = this.deps.crypto.generateApiToken();
    const token: TokenRecord = {
      id: this.deps.newId(),
      name: input.name,
      scope,
      tokenHash: this.deps.crypto.sha256Hex(tokenValue),
      createdAt: this.deps.clock.now(),
      lastUsedAt: null,
      revokedAt: null,
    };
    await this.deps.stores.tokens.insert(token);
    await this.deps.activity.record({
      actor: 'operator',
      action: 'token.created',
      result: 'ok',
      details: { id: token.id, name: token.name, scope: token.scope },
    });
    return { token: tokenValue, summary: toTokenSummary(token) };
  }

  async revokeToken(id: string): Promise<void> {
    const token = await this.deps.stores.tokens.getById(id);
    if (!token) {
      throw new AppError('not-found', `Token "${id}" not found`);
    }
    if (token.revokedAt !== null) return;
    await this.revokeRecord(token);
  }

  async revokeTokenByName(name: string): Promise<void> {
    const token = await this.deps.stores.tokens.getByName(name);
    if (!token || token.revokedAt !== null) {
      throw new AppError('not-found', `Token "${name}" not found`);
    }
    await this.revokeRecord(token);
  }

  async resetPassword(): Promise<{ username: string; password: string }> {
    const operator = await this.deps.stores.operator.get();
    if (!operator) {
      throw new AppError('not-found', 'No Operator exists yet');
    }
    const password = this.deps.crypto.generatePassword();
    const passwordHash = await this.deps.crypto.hashPassword(password);
    await this.deps.stores.operator.updatePassword(operator.id, passwordHash);
    await this.deps.stores.sessions.deleteAll();
    return { username: operator.username, password };
  }

  private async createSession(operatorId: string, now: Date): Promise<string> {
    const sessionToken = this.deps.crypto.generateSessionToken();
    await this.deps.stores.sessions.insert({
      id: this.deps.crypto.sha256Hex(sessionToken),
      operatorId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      lastSeenAt: now,
    });
    return sessionToken;
  }

  private async withSetupLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.setupQueue;
    let release: () => void = () => undefined;
    this.setupQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async revokeRecord(token: TokenRecord): Promise<void> {
    await this.deps.stores.tokens.revoke(token.id, this.deps.clock.now());
    await this.deps.activity.record({
      actor: 'operator',
      action: 'token.revoked',
      result: 'ok',
      details: { id: token.id, name: token.name },
    });
  }
}
