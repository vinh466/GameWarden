import { z } from 'zod';

import { JobLogDataSchema, JobStateSchema, JobSummarySchema } from '../events.ts';

export const ListJobsQuerySchema = z.object({
  instanceId: z.string().min(1).optional(),
  state: JobStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListJobsQuery = z.infer<typeof ListJobsQuerySchema>;

export const JobIdParamsSchema = z.object({
  id: z.string().min(1),
});
export type JobIdParams = z.infer<typeof JobIdParamsSchema>;

export const JobListResponseSchema = z.object({
  jobs: z.array(JobSummarySchema),
});
export type JobListResponse = z.infer<typeof JobListResponseSchema>;

export const JobDetailResponseSchema = z.object({
  job: JobSummarySchema,
  log: z.array(JobLogDataSchema),
});
export type JobDetailResponse = z.infer<typeof JobDetailResponseSchema>;

export const JobCancelResponseSchema = z.object({
  job: JobSummarySchema,
});
export type JobCancelResponse = z.infer<typeof JobCancelResponseSchema>;
