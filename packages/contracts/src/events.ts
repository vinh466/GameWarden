import { z } from 'zod';

// SSE events of `GET /api/v1/events` (docs/architecture/contracts/api.md#events).

export const InstanceStateSchema = z.enum([
  'not-installed',
  'installing',
  'stopped',
  'starting',
  'running',
  'stopping',
  'updating',
  'faulted',
]);
export const DesiredStateSchema = z.enum(['running', 'stopped']);
export const JobKindSchema = z.enum(['install', 'start', 'stop', 'restart', 'delete', 'update-image', 'update-check']);
export const JobStateSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);

export const HelloDataSchema = z.object({
  coreId: z.string(),
  version: z.string(),
  startedAt: z.string(),
});

export const InstanceSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  adapterId: z.string(),
  adapterName: z.string(),
  state: InstanceStateSchema,
  desired: DesiredStateSchema,
  flags: z.array(z.literal('unhealthy')),
  activeJob: z
    .object({
      id: z.string(),
      kind: JobKindSchema,
      step: z.string().nullable(),
      progress: z.number().nullable(),
    })
    .nullable(),
  ports: z.array(
    z.object({
      name: z.string(),
      host: z.number(),
      container: z.number(),
      protocol: z.enum(['tcp', 'udp']),
    }),
  ),
  connectAddress: z.string().nullable(),
  image: z.string(),
  updatedAt: z.string(),
});

export const InstanceRemovedDataSchema = z.object({ id: z.string() });

export const JobSummarySchema = z.object({
  id: z.string(),
  instanceId: z.string().nullable(),
  kind: JobKindSchema,
  state: JobStateSchema,
  step: z.string().nullable(),
  progress: z.number().nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const JobLogDataSchema = z.object({
  jobId: z.string(),
  seq: z.number(),
  at: z.string(),
  line: z.string(),
});

export const ActivityRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  actor: z.string(),
  action: z.string(),
  instanceId: z.string().nullable(),
  jobId: z.string().nullable(),
  result: z.enum(['ok', 'failed']),
  details: z.record(z.string(), z.unknown()).nullable(),
});

export const CoreEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), data: HelloDataSchema }),
  z.object({ type: z.literal('instance.updated'), data: InstanceSummarySchema }),
  z.object({ type: z.literal('instance.removed'), data: InstanceRemovedDataSchema }),
  z.object({ type: z.literal('job.updated'), data: JobSummarySchema }),
  z.object({ type: z.literal('job.log'), data: JobLogDataSchema }),
  z.object({ type: z.literal('activity.created'), data: ActivityRowSchema }),
]);

export type InstanceSummary = z.infer<typeof InstanceSummarySchema>;
export type JobSummary = z.infer<typeof JobSummarySchema>;
export type JobLogData = z.infer<typeof JobLogDataSchema>;
export type ActivityRow = z.infer<typeof ActivityRowSchema>;
export type CoreEvent = z.infer<typeof CoreEventSchema>;
