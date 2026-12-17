import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  InstanceIdParamsSchema,
  ScheduleListResponseSchema,
  ScheduleParamsSchema,
  ScheduleResponseSchema,
  UpdateScheduleRequestSchema,
  type ScheduleListResponse,
  type ScheduleResponse,
} from '@gamewarden/contracts';

import type { Core } from '../../app/core.ts';
import { listSchedules, putSchedule } from '../../app/scheduler.ts';

export function registerScheduleRoutes(app: FastifyInstance, getCore: () => Core): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/instances/:id/schedules',
    {
      config: { auth: 'any' },
      schema: {
        params: InstanceIdParamsSchema,
        response: { 200: ScheduleListResponseSchema },
      },
    },
    async (request): Promise<ScheduleListResponse> => ({
      schedules: await listSchedules(getCore().ctx, request.params.id),
    }),
  );

  server.put(
    '/instances/:id/schedules/:kind',
    {
      config: { auth: 'session' },
      schema: {
        params: ScheduleParamsSchema,
        body: UpdateScheduleRequestSchema,
        response: { 200: ScheduleResponseSchema },
      },
    },
    async (request): Promise<ScheduleResponse> => {
      const core = getCore();
      const schedule = await putSchedule(
        core.ctx,
        core.scheduler,
        request.params.id,
        request.params.kind,
        request.body,
      );
      return { schedule };
    },
  );
}
