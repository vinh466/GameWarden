import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  JobCancelResponseSchema,
  JobDetailResponseSchema,
  JobIdParamsSchema,
  JobListResponseSchema,
  ListJobsQuerySchema,
  type JobCancelResponse,
  type JobDetailResponse,
  type JobListResponse,
} from '@gamewarden/contracts';

import type { Core } from '../../app/core.ts';
import { toJobSummary } from '../../app/jobs/types.ts';
import { getJob, listJobs } from '../../app/reads.ts';

export function registerJobRoutes(app: FastifyInstance, getCore: () => Core): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/jobs',
    {
      config: { auth: 'any' },
      schema: {
        querystring: ListJobsQuerySchema,
        response: { 200: JobListResponseSchema },
      },
    },
    async (request): Promise<JobListResponse> => {
      const { instanceId, state, limit } = request.query;
      return {
        jobs: await listJobs(getCore().ctx, {
          ...(instanceId !== undefined ? { instanceId } : {}),
          ...(state !== undefined ? { state } : {}),
          limit,
        }),
      };
    },
  );

  server.get(
    '/jobs/:id',
    {
      config: { auth: 'any' },
      schema: {
        params: JobIdParamsSchema,
        response: { 200: JobDetailResponseSchema },
      },
    },
    async (request): Promise<JobDetailResponse> => getJob(getCore().ctx, request.params.id),
  );

  server.post(
    '/jobs/:id/cancel',
    {
      config: { auth: 'session' },
      schema: {
        params: JobIdParamsSchema,
        response: { 200: JobCancelResponseSchema },
      },
    },
    async (request): Promise<JobCancelResponse> => {
      const job = await getCore().commands.cancelJob(request.params.id);
      return { job: toJobSummary(job) };
    },
  );
}
