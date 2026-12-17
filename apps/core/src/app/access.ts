import type { TokenScope } from '@gamewarden/contracts';

import { AppError } from './errors.ts';
import type { ActivityLog } from './activity.ts';
import type { Clock, Logger } from './ports.ts';

export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const SESSION_LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;
export const TOKEN_LAST_USED_INTERVAL_MS = 60 * 1000;
export const LOGIN_THROTTLE_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_THROTTLE_MAX_FAILURES = 5;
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
  private readonly loginFailures = new Map<string, LoginFailures>();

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
    await this.deps.stores.operator.create(operator);
    await this.deps.stores.settings.delete(SETUP_TOKEN_SETTING);
    const sessionToken = await this.createSession(operator.id, now);
    return { username: operator.username, sessionToken };
  }

  async login(input: {
    username: string;
    password: string;
    clientAddress: string;
  }): Promise<{ username: string; sessionToken: string }> {
    const now = this.deps.clock.now();
    this.checkThrottle(input.clientAddress, now);

    const operator = await this.deps.stores.operator.get();
    let passwordOk = false;
    if (operator) {
      passwordOk = await this.deps.crypto.verifyPassword(input.password, operator.passwordHash);
    }
    if (!operator || operator.username !== input.username || !passwordOk) {
      this.recordFailure(input.clientAddress, now);
      await this.deps.activity.record({
        actor: 'operator',
        action: 'operator.login-failed',
        result: 'failed',
        details: { username: input.username, client: input.clientAddress },
      });
      throw new AppError('unauthenticated', 'Invalid username or password');
    }

    this.loginFailures.delete(input.clientAddress);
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
    if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_LAST_SEEN_INTERVAL_MS) {
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
      await this.deps.stores.sessions.touch(id, now, expiresAt);
    }
    return { operatorId: operator.id, username: operator.username };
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

  private checkThrottle(clientAddress: string, now: Date): void {
    const state = this.loginFailures.get(clientAddress);
    if (!state) return;
    const elapsed = now.getTime() - state.firstFailedAtMs;
    if (elapsed >= LOGIN_THROTTLE_WINDOW_MS) {
      this.loginFailures.delete(clientAddress);
      return;
    }
    if (state.failures >= LOGIN_THROTTLE_MAX_FAILURES) {
      const retryAfterSec = Math.max(1, Math.ceil((LOGIN_THROTTLE_WINDOW_MS - elapsed) / 1000));
      throw new AppError('too-many-attempts', `Too many failed login attempts; retry in ${retryAfterSec} seconds`, {
        retryAfterSec,
      });
    }
  }

  private recordFailure(clientAddress: string, now: Date): void {
    const state = this.loginFailures.get(clientAddress);
    if (!state || now.getTime() - state.firstFailedAtMs >= LOGIN_THROTTLE_WINDOW_MS) {
      this.loginFailures.set(clientAddress, { failures: 1, firstFailedAtMs: now.getTime() });
      return;
    }
    this.loginFailures.set(clientAddress, {
      failures: state.failures + 1,
      firstFailedAtMs: state.firstFailedAtMs,
    });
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
