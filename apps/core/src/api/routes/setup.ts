import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { SetupRequestSchema, SetupResponseSchema, SetupStatusResponseSchema } from '@gamewarden/contracts';

import type { AccessService } from '../../app/access.ts';
import { setSessionCookie } from '../auth.ts';

export function registerSetupRoutes(app: FastifyInstance, getAccess: () => AccessService): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/setup',
    {
      config: { auth: 'public' },
      schema: {
        response: {
          200: SetupStatusResponseSchema,
        },
      },
    },
    async () => ({ needed: await getAccess().setupNeeded() }),
  );

  server.post(
    '/setup',
    {
      config: { auth: 'public' },
      schema: {
        body: SetupRequestSchema,
        response: {
          200: SetupResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const result = await getAccess().setup(request.body);
      setSessionCookie(reply, result.sessionToken);
      return { username: result.username };
    },
  );
}
