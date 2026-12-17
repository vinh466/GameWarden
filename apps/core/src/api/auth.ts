import { BlockList, isIP } from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { TokenScope } from '@gamewarden/contracts';

import { SESSION_TTL_MS, type AccessService, type TokenIdentity } from '../app/access.ts';
import { AppError } from '../app/errors.ts';
import type { Config } from '../config.ts';

export const SESSION_COOKIE = 'gw_session';

export type AuthMode = 'public' | 'any' | 'session' | 'token';

export type AuthContext =
  | { kind: 'operator'; operatorId: string; username: string }
  | { kind: 'token'; tokenId: string; name: string; scope: TokenScope };

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: AuthMode;
  }

  interface FastifyRequest {
    auth?: AuthContext;
  }
}

function normalizeAddress(address: string): string {
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.slice('::ffff:'.length);
    if (isIP(v4) === 4) return v4;
  }
  return lower;
}

function isLoopback(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return address.split('.')[0] === '127';
  if (family === 6) return address === '::1' || address === '0:0:0:0:0:0:0:1';
  return false;
}

/** Parses `GW_ALLOW` (comma-separated IP addresses and CIDR ranges) into a BlockList. */
export function parseAllowList(spec: string): BlockList {
  const list = new BlockList();
  for (const rawEntry of spec.split(',')) {
    const entry = rawEntry.trim();
    if (entry.length === 0) continue;
    const parts = entry.split('/');
    if (parts.length > 2) {
      throw new Error(`Invalid GW_ALLOW entry "${entry}"`);
    }
    const address = parts[0] ?? '';
    const family = isIP(address);
    if (family === 0) {
      throw new Error(`Invalid GW_ALLOW entry "${entry}"`);
    }
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (parts.length === 2) {
      const prefix = Number(parts[1]);
      const maxPrefix = family === 4 ? 32 : 128;
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) {
        throw new Error(`Invalid GW_ALLOW entry "${entry}"`);
      }
      list.addSubnet(address, prefix, type);
    } else {
      list.addAddress(address, type);
    }
  }
  return list;
}

function isAddressAllowed(request: FastifyRequest, allowList: BlockList): boolean {
  const rawRemote = request.socket.remoteAddress ?? request.ip;
  if (!rawRemote) return false;
  const remote = normalizeAddress(rawRemote);
  if (isLoopback(remote)) return true;
  const rawLocal = request.socket.localAddress;
  if (rawLocal && normalizeAddress(rawLocal) === remote) return true;
  const family = isIP(remote);
  if (family === 0) return false;
  return allowList.check(remote, family === 4 ? 'ipv4' : 'ipv6');
}

function hostWithoutPort(header: string): string | undefined {
  const trimmed = header.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end === -1) return undefined;
    const host = trimmed.slice(1, end);
    const rest = trimmed.slice(end + 1);
    if (rest !== '' && !/^:\d+$/.test(rest)) return undefined;
    return host;
  }
  const firstColon = trimmed.indexOf(':');
  if (firstColon !== -1) {
    if (trimmed.indexOf(':', firstColon + 1) !== -1) {
      return isIP(trimmed) !== 0 ? trimmed : undefined;
    }
    const host = trimmed.slice(0, firstColon);
    const port = trimmed.slice(firstColon + 1);
    if (!/^\d+$/.test(port)) return undefined;
    return host;
  }
  return trimmed;
}

function isHostAllowed(hostHeader: string | undefined, publicHost: string): boolean {
  if (!hostHeader) return false;
  const host = hostWithoutPort(hostHeader);
  if (!host) return false;
  if (isIP(host) !== 0) return true;
  if (host === 'localhost') return true;
  if (publicHost !== '') {
    const allowed = hostWithoutPort(publicHost);
    if (allowed !== undefined && host === allowed) return true;
  }
  return false;
}

function isSameOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (typeof origin !== 'string' || origin.length === 0 || origin === 'null') return false;
  if (typeof host !== 'string' || host.length === 0) return false;
  try {
    const originUrl = new URL(origin);
    const ownUrl = new URL(`${request.protocol}://${host}`);
    return originUrl.origin === ownUrl.origin;
  } catch {
    return false;
  }
}

function parseBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

export function sessionCookieFrom(app: FastifyInstance, request: FastifyRequest): string | undefined {
  const cookies = app.parseCookie(request.headers.cookie ?? '');
  return cookies[SESSION_COOKIE];
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
  });
}

export interface AccessHookOptions {
  config: Config;
  getAccess: () => AccessService;
}

/** The activity actor of an authenticated request. */
export function actorOf(request: FastifyRequest): string {
  const auth = request.auth;
  if (!auth) throw new AppError('unauthenticated', 'Authentication required');
  return auth.kind === 'operator' ? 'operator' : `token:${auth.name}`;
}

export function isProtectedPath(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split('?')[0] ?? url;
  return path === '/api' || path.startsWith('/api/') || path === '/mcp' || path.startsWith('/mcp/');
}

/**
 * Resolves a route's auth mode. A missing declaration under /api or /mcp is denied with 401 unauthenticated; routes
 * elsewhere default to public.
 */
export function resolveAuthMode(configured: AuthMode | undefined, url: string | undefined): AuthMode {
  if (configured !== undefined) return configured;
  if (isProtectedPath(url)) {
    throw new AppError('unauthenticated', 'Authentication required');
  }
  return 'public';
}

/** Root hooks: startup check for declared auth, allow-list and Host check, CSRF check, then the route's auth mode. */
export function registerAccessHooks(app: FastifyInstance, options: AccessHookOptions): void {
  const allowList = parseAllowList(options.config.allow);

  app.addHook('onRoute', (route) => {
    const url = route.url ?? route.path;
    if (isProtectedPath(url)) {
      if (route.config?.auth === undefined) {
        const methods = Array.isArray(route.method) ? route.method.join(',') : route.method;
        throw new Error(`Route ${methods} ${url} under /api or /mcp must declare config.auth`);
      }
      return;
    }
    if (route.config?.auth === undefined) {
      route.config = { ...route.config, auth: 'public' };
    }
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!isAddressAllowed(request, allowList)) {
      throw new AppError('forbidden-address', 'Client address is not allowed');
    }
    if (!isHostAllowed(request.headers.host, options.config.publicHost)) {
      const rawHost = typeof request.headers.host === 'string' ? request.headers.host : '';
      const host = hostWithoutPort(rawHost) ?? rawHost;
      throw new AppError('forbidden-address', `Host "${host}" is not allowed`);
    }

    const sessionToken = sessionCookieFrom(app, request);
    if (sessionToken !== undefined && request.method !== 'GET' && request.method !== 'HEAD') {
      if (!isSameOrigin(request)) {
        throw new AppError('csrf', 'Cross-site request blocked');
      }
    }

    const mode = resolveAuthMode(request.routeOptions.config.auth, request.routeOptions.url ?? request.url);
    if (mode === 'public') return;

    const access = options.getAccess();
    if (mode === 'token') {
      const bearer = parseBearer(request.headers.authorization);
      const tokenIdentity = bearer === undefined ? undefined : await access.authenticateToken(bearer);
      if (!tokenIdentity) {
        throw new AppError('unauthenticated', 'Authentication required');
      }
      request.auth = {
        kind: 'token',
        tokenId: tokenIdentity.id,
        name: tokenIdentity.name,
        scope: tokenIdentity.scope,
      };
      return;
    }

    const sessionIdentity = await access.authenticateSession(sessionToken);
    if (sessionIdentity) {
      if (sessionIdentity.renewed && sessionToken !== undefined) {
        setSessionCookie(reply, sessionToken);
      }
      request.auth = {
        kind: 'operator',
        operatorId: sessionIdentity.operatorId,
        username: sessionIdentity.username,
      };
      return;
    }

    const bearer = parseBearer(request.headers.authorization);
    let tokenIdentity: TokenIdentity | undefined;
    if (bearer !== undefined) {
      tokenIdentity = await access.authenticateToken(bearer);
    }

    if (mode === 'session') {
      if (tokenIdentity) {
        throw new AppError('forbidden', 'A session is required; API tokens cannot use this endpoint');
      }
      throw new AppError('unauthenticated', 'Authentication required');
    }

    if (!tokenIdentity) {
      throw new AppError('unauthenticated', 'Authentication required');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      throw new AppError('forbidden', 'Read tokens may only call GET and HEAD');
    }
    request.auth = {
      kind: 'token',
      tokenId: tokenIdentity.id,
      name: tokenIdentity.name,
      scope: tokenIdentity.scope,
    };
  });
}
