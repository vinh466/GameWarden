import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ActivityListResponseSchema, ListActivityQuerySchema, type ActivityListResponse } from '@gamewarden/contracts';

import type { Core } from '../../app/core.ts';
import { listActivity } from '../../app/reads.ts';

export function registerActivityRoutes(app: FastifyInstance, getCore: () => Core): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/activity',
    {
      config: { auth: 'any' },
      schema: {
        querystring: ListActivityQuerySchema,
        response: { 200: ActivityListResponseSchema },
      },
    },
    async (request): Promise<ActivityListResponse> => {
      const { instanceId, before, limit } = request.query;
      return {
        activity: await listActivity(getCore().ctx, {
          ...(instanceId !== undefined ? { instanceId } : {}),
          ...(before !== undefined ? { before } : {}),
          limit,
        }),
      };
    },
  );
}
