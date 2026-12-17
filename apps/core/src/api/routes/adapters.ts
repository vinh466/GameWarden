import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AdapterDetailResponseSchema,
  AdapterIdParamsSchema,
  AdapterListResponseSchema,
  type AdapterDetailResponse,
  type AdapterListResponse,
} from '@gamewarden/contracts';

import { getAdapter, listAdapters, type AdapterCatalog } from '../../app/reads.ts';

export function registerAdapterRoutes(app: FastifyInstance, getCatalog: () => AdapterCatalog): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/adapters',
    {
      config: { auth: 'any' },
      schema: {
        response: { 200: AdapterListResponseSchema },
      },
    },
    (): AdapterListResponse => ({ adapters: listAdapters(getCatalog()) }),
  );

  server.get(
    '/adapters/:id',
    {
      config: { auth: 'any' },
      schema: {
        params: AdapterIdParamsSchema,
        response: { 200: AdapterDetailResponseSchema },
      },
    },
    (request): AdapterDetailResponse => ({ adapter: getAdapter(getCatalog(), request.params.id) }),
  );
}
