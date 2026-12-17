import type { FastifyInstance } from 'fastify';

import type { AccessService } from '../../app/access.ts';
import type { Core } from '../../app/core.ts';
import type { Config } from '../../config.ts';
import { sessionCookieFrom } from '../auth.ts';
import { openSse } from '../sse.ts';

/** `GET /events`: `hello`, then every bus event (the bus already redacted it). */
export function registerEventRoutes(
  app: FastifyInstance,
  config: Config,
  getCore: () => Core,
  getAccess: () => AccessService,
): void {
  app.get('/events', { config: { auth: 'any' }, schema: { hide: true } }, (request, reply) => {
    const core = getCore();
    const stream = openSse(request, reply, { recheck: streamRecheck(app, request, getAccess) });
    stream.send({
      event: 'hello',
      data: { coreId: config.coreId, version: config.version, startedAt: core.coreStartedAt.toISOString() },
    });
    stream.onClose(core.events.subscribe((event) => stream.send({ event: event.type, data: event.data })));
  });
}

/** Re-checks the credential the stream was opened with: the session or the bearer token. */
export function streamRecheck(
  app: FastifyInstance,
  request: Parameters<typeof sessionCookieFrom>[1],
  getAccess: () => AccessService,
): () => Promise<boolean> {
  const sessionToken = sessionCookieFrom(app, request);
  const bearer = /^Bearer\s+(\S+)$/i.exec((request.headers.authorization ?? '').trim())?.[1];
  return async () => {
    const access = getAccess();
    if ((await access.authenticateSession(sessionToken)) !== undefined) return true;
    return bearer !== undefined && (await access.authenticateToken(bearer)) !== undefined;
  };
}
