import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  DebugConfigResponseSchema,
  DebugDoctorResponseSchema,
  DebugLogsQuerySchema,
  DebugLogsResponseSchema,
  DebugQueuesResponseSchema,
  DebugReconcileResponseSchema,
  DebugRuntimeResponseSchema,
  InstanceIdParamsSchema,
  type DebugConfigResponse,
  type DebugDoctorResponse,
  type DebugLogsResponse,
  type DebugQueuesResponse,
  type DebugReconcileResponse,
  type DebugRuntimeResponse,
} from '@gamewarden/contracts';

import type { Core } from '../../app/core.ts';
import type { Doctor, LogRingReader } from '../../app/ports.ts';
import {
  debugConfig,
  debugDoctor,
  debugLogs,
  debugQueues,
  debugReconcile,
  debugRuntimeInspect,
  type AdapterCatalog,
} from '../../app/reads.ts';
import type { Config } from '../../config.ts';

export interface DebugRouteDeps {
  config: Config;
  getCore: () => Core;
  getCatalog: () => AdapterCatalog;
  getLogRing: () => LogRingReader;
  getDoctor: () => Doctor;
}

export function registerDebugRoutes(app: FastifyInstance, deps: DebugRouteDeps): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/debug/reconcile',
    {
      config: { auth: 'any' },
      schema: { response: { 200: DebugReconcileResponseSchema } },
    },
    async (): Promise<DebugReconcileResponse> => {
      const core = deps.getCore();
      return await debugReconcile(core.ctx, core.reconciler);
    },
  );

  server.get(
    '/debug/queues',
    {
      config: { auth: 'any' },
      schema: { response: { 200: DebugQueuesResponseSchema } },
    },
    (): DebugQueuesResponse => debugQueues(deps.getCore().ctx),
  );

  server.get(
    '/debug/runtime/:id',
    {
      config: { auth: 'any' },
      schema: {
        params: InstanceIdParamsSchema,
        response: { 200: DebugRuntimeResponseSchema },
      },
    },
    (request): Promise<DebugRuntimeResponse> => debugRuntimeInspect(deps.getCore().ctx, request.params.id),
  );

  server.get(
    '/debug/config',
    {
      config: { auth: 'any' },
      schema: { response: { 200: DebugConfigResponseSchema } },
    },
    (): DebugConfigResponse => debugConfig(deps.config, deps.getCatalog()),
  );

  server.get(
    '/debug/doctor',
    {
      config: { auth: 'any' },
      schema: { response: { 200: DebugDoctorResponseSchema } },
    },
    async (): Promise<DebugDoctorResponse> => await debugDoctor(deps.getDoctor()),
  );

  server.get(
    '/debug/logs',
    {
      config: { auth: 'any' },
      schema: {
        querystring: DebugLogsQuerySchema,
        response: { 200: DebugLogsResponseSchema },
      },
    },
    (request): DebugLogsResponse => debugLogs(deps.getLogRing(), request.query),
  );
}
