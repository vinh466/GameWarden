import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CreateInstanceRequestSchema,
  CreateInstanceResponseSchema,
  DeleteInstanceRequestSchema,
  InstanceActionParamsSchema,
  InstanceDetailResponseSchema,
  InstanceIdParamsSchema,
  InstanceListResponseSchema,
  InstanceResponseSchema,
  JobIdResponseSchema,
  RevealSecretParamsSchema,
  RevealSecretResponseSchema,
  UpdateInstanceRequestSchema,
  type CreateInstanceResponse,
  type InstanceDetailResponse,
  type InstanceListResponse,
  type InstanceResponse,
  type JobIdResponse,
  type RevealSecretResponse,
} from '@gamewarden/contracts';

import type { Core } from '../../app/core.ts';
import type { CreateInput, UpdateInput } from '../../app/commands.ts';
import { queueUpdateCheck } from '../../app/jobs/update-check.ts';
import { getInstance, listInstances, summaryOf } from '../../app/reads.ts';
import { actorOf } from '../auth.ts';

export function registerInstanceRoutes(app: FastifyInstance, getCore: () => Core): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/instances',
    {
      config: { auth: 'any' },
      schema: {
        response: { 200: InstanceListResponseSchema },
      },
    },
    async (): Promise<InstanceListResponse> => ({ instances: await listInstances(getCore().ctx) }),
  );

  server.post(
    '/instances',
    {
      config: { auth: 'session' },
      schema: {
        body: CreateInstanceRequestSchema,
        response: { 201: CreateInstanceResponseSchema },
      },
    },
    async (request, reply): Promise<CreateInstanceResponse> => {
      const body = request.body;
      const input: CreateInput = {
        name: body.name,
        adapterId: body.adapterId,
        ...(body.ports !== undefined ? { ports: body.ports } : {}),
        ...(body.settings !== undefined ? { settings: body.settings } : {}),
        ...(body.secrets !== undefined ? { secrets: body.secrets } : {}),
        ...(body.startAfterInstall !== undefined ? { startAfterInstall: body.startAfterInstall } : {}),
        ...(body.memoryLimit !== undefined ? { memoryLimit: body.memoryLimit } : {}),
      };
      const core = getCore();
      const result = await core.commands.create(input, actorOf(request));
      reply.code(201);
      return { instance: await summaryOf(core.ctx, result.instance), jobId: result.jobId };
    },
  );

  server.get(
    '/instances/:id',
    {
      config: { auth: 'any' },
      schema: {
        params: InstanceIdParamsSchema,
        response: { 200: InstanceDetailResponseSchema },
      },
    },
    async (request): Promise<InstanceDetailResponse> => ({
      instance: await getInstance(getCore().ctx, request.params.id),
    }),
  );

  server.patch(
    '/instances/:id',
    {
      config: { auth: 'session' },
      schema: {
        params: InstanceIdParamsSchema,
        body: UpdateInstanceRequestSchema,
        response: { 200: InstanceResponseSchema },
      },
    },
    async (request): Promise<InstanceResponse> => {
      const body = request.body;
      const input: UpdateInput = {
        ...(body.settings !== undefined ? { settings: body.settings } : {}),
        ...(body.ports !== undefined ? { ports: body.ports } : {}),
        ...(body.memoryLimit !== undefined ? { memoryLimit: body.memoryLimit } : {}),
      };
      const core = getCore();
      const updated = await core.commands.update(request.params.id, input, actorOf(request));
      return { instance: await summaryOf(core.ctx, updated) };
    },
  );

  server.post(
    '/instances/:id/actions/update-check',
    {
      config: { auth: 'session' },
      schema: {
        params: InstanceIdParamsSchema,
        response: { 202: JobIdResponseSchema },
      },
    },
    async (request, reply): Promise<JobIdResponse> => {
      const core = getCore();
      const job = await queueUpdateCheck(core.ctx, request.params.id, actorOf(request));
      reply.code(202);
      return { jobId: job.id };
    },
  );

  server.post(
    '/instances/:id/actions/:action',
    {
      config: { auth: 'session' },
      schema: {
        params: InstanceActionParamsSchema,
        response: { 200: InstanceResponseSchema, 202: JobIdResponseSchema },
      },
    },
    async (request, reply): Promise<InstanceResponse | JobIdResponse> => {
      const core = getCore();
      const { id, action } = request.params;
      const actor = actorOf(request);
      if (action === 'start') {
        const instance = await core.commands.start(id, actor);
        return { instance: await summaryOf(core.ctx, instance) };
      }
      if (action === 'stop') {
        const instance = await core.commands.stop(id, actor);
        return { instance: await summaryOf(core.ctx, instance) };
      }
      const result =
        action === 'restart'
          ? await core.commands.restart(id, actor)
          : action === 'update-image'
            ? await core.commands.updateImage(id, actor)
            : await core.commands.install(id, actor);
      reply.code(202);
      return result;
    },
  );

  server.delete(
    '/instances/:id',
    {
      config: { auth: 'session' },
      schema: {
        params: InstanceIdParamsSchema,
        body: DeleteInstanceRequestSchema,
        response: { 202: JobIdResponseSchema },
      },
    },
    async (request, reply): Promise<JobIdResponse> => {
      const body = request.body;
      const result = await getCore().commands.delete(
        request.params.id,
        {
          purge: body.purge,
          ...(body.confirmName !== undefined ? { confirmName: body.confirmName } : {}),
        },
        actorOf(request),
      );
      reply.code(202);
      return result;
    },
  );

  server.post(
    '/instances/:id/secrets/:key/reveal',
    {
      config: { auth: 'session', revealsSecret: true },
      schema: {
        params: RevealSecretParamsSchema,
        response: { 200: RevealSecretResponseSchema },
      },
    },
    async (request, reply): Promise<RevealSecretResponse> => {
      const value = await getCore().commands.revealSecret(request.params.id, request.params.key, actorOf(request));
      reply.header('cache-control', 'no-store');
      return { value };
    },
  );
}
