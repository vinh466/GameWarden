import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { HealthResponseSchema } from '@gamewarden/contracts';

import type { Config } from '../../config.ts';

export function registerHealthRoutes(app: FastifyInstance, config: Config): void {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/health',
    {
      config: { auth: 'public' },
      schema: {
        response: {
          200: HealthResponseSchema,
        },
      },
    },
    () => ({
      status: 'ok' as const,
      version: config.version,
      revision: config.revision,
      coreId: config.coreId,
    }),
  );
}
