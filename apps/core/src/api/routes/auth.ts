import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AuthMeResponseSchema,
  LoginRequestSchema,
  LoginResponseSchema,
  type AuthMeResponse,
} from '@gamewarden/contracts';

import type { AccessService } from '../../app/access.ts';
import { AppError } from '../../app/errors.ts';
import { clearSessionCookie, sessionCookieFrom, setSessionCookie } from '../auth.ts';

export function registerAuthRoutes(app: FastifyInstance, getAccess: () => AccessService): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post(
    '/auth/login',
    {
      config: { auth: 'public' },
      schema: {
        body: LoginRequestSchema,
        response: {
          200: LoginResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await getAccess().login({
        username: request.body.username,
        password: request.body.password,
        clientAddress: request.ip,
      });
      setSessionCookie(reply, result.sessionToken);
      return { username: result.username };
    },
  );

  server.post(
    '/auth/logout',
    {
      config: { auth: 'session' },
    },
    async (request, reply) => {
      const token = sessionCookieFrom(app, request);
      await getAccess().logout(token);
      clearSessionCookie(reply);
      return reply.code(204).send();
    },
  );

  server.get(
    '/auth/me',
    {
      config: { auth: 'any' },
      schema: {
        response: {
          200: AuthMeResponseSchema,
        },
      },
    },
    (request): AuthMeResponse => {
      const auth = request.auth;
      if (!auth) {
        throw new AppError('unauthenticated', 'Authentication required');
      }
      if (auth.kind === 'operator') {
        return { kind: 'operator', username: auth.username };
      }
      return { kind: 'token', name: auth.name, scope: auth.scope };
    },
  );
}
