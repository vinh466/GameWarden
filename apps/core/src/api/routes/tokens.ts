import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CreateTokenRequestSchema,
  TokenCreatedResponseSchema,
  TokenIdParamsSchema,
  TokenListResponseSchema,
  type TokenCreatedResponse,
  type TokenSummary,
} from '@gamewarden/contracts';

import type { AccessService, TokenSummary as TokenSummaryRecord } from '../../app/access.ts';

function serializeToken(summary: TokenSummaryRecord): TokenSummary {
  return {
    id: summary.id,
    name: summary.name,
    scope: summary.scope,
    createdAt: summary.createdAt.toISOString(),
    lastUsedAt: summary.lastUsedAt === null ? null : summary.lastUsedAt.toISOString(),
    revokedAt: summary.revokedAt === null ? null : summary.revokedAt.toISOString(),
  };
}

export function registerTokenRoutes(app: FastifyInstance, getAccess: () => AccessService): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/tokens',
    {
      config: { auth: 'session' },
      schema: {
        response: {
          200: TokenListResponseSchema,
        },
      },
    },
    async () => {
      const tokens = await getAccess().listTokens();
      return { tokens: tokens.map(serializeToken) };
    },
  );

  server.post(
    '/tokens',
    {
      config: { auth: 'session', revealsSecret: true },
      schema: {
        body: CreateTokenRequestSchema,
        response: {
          201: TokenCreatedResponseSchema,
        },
      },
    },
    async (request, reply): Promise<TokenCreatedResponse> => {
      const result = await getAccess().createToken({
        name: request.body.name,
        scope: request.body.scope,
      });
      reply.code(201);
      reply.header('cache-control', 'no-store');
      return { ...serializeToken(result.summary), token: result.token };
    },
  );

  server.delete(
    '/tokens/:id',
    {
      config: { auth: 'session' },
      schema: {
        params: TokenIdParamsSchema,
      },
    },
    async (request, reply) => {
      await getAccess().revokeToken(request.params.id);
      return reply.code(204).send();
    },
  );
}
