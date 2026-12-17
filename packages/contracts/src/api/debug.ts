import { z } from 'zod';

import { DesiredStateSchema, InstanceStateSchema, JobKindSchema } from '../events.ts';
import { AdapterSummarySchema } from './adapters.ts';

// Read-only introspection responses of `/api/v1/debug/*` (API, Debug).

export const DebugContainerStatusSchema = z.enum([
  'created',
  'running',
  'paused',
  'restarting',
  'removing',
  'exited',
  'dead',
]);

export const DebugContainerHealthSchema = z.enum(['none', 'starting', 'healthy', 'unhealthy']);

export const DebugContainerSchema = z.object({
  status: DebugContainerStatusSchema,
  health: DebugContainerHealthSchema,
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  exitCode: z.number().int().nullable(),
});
export type DebugContainer = z.infer<typeof DebugContainerSchema>;

export const DebugCrashSchema = z.object({
  count: z.number().int(),
  nextRestartAt: z.string().nullable(),
  lastExitCode: z.number().int().nullable(),
  lastExitAt: z.string().nullable(),
});
export type DebugCrash = z.infer<typeof DebugCrashSchema>;

export const DebugConvergeActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('start'), recreate: z.boolean() }),
  z.object({ kind: z.literal('stop') }),
  z.object({ kind: z.literal('wait'), until: z.string() }),
  z.object({ kind: z.literal('crash'), exitCode: z.number().int().nullable(), finishedAt: z.string() }),
  z.object({ kind: z.literal('readiness-timeout') }),
  z.object({ kind: z.literal('reset-crashes') }),
]);
export type DebugConvergeAction = z.infer<typeof DebugConvergeActionSchema>;

export const DebugLastPlanSchema = z.object({
  action: DebugConvergeActionSchema,
  at: z.string(),
});
export type DebugLastPlan = z.infer<typeof DebugLastPlanSchema>;

export const DebugReconcileEntrySchema = z.object({
  id: z.string(),
  desired: DesiredStateSchema,
  state: InstanceStateSchema,
  flags: z.array(z.literal('unhealthy')),
  container: DebugContainerSchema.nullable(),
  crash: DebugCrashSchema,
  lastPlan: DebugLastPlanSchema.nullable(),
  nextRestartAt: z.string().nullable(),
  runtimeError: z.string().optional(),
});
export type DebugReconcileEntry = z.infer<typeof DebugReconcileEntrySchema>;

export const DebugReconcileResponseSchema = z.array(DebugReconcileEntrySchema);
export type DebugReconcileResponse = z.infer<typeof DebugReconcileResponseSchema>;

export const DebugQueueItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('converge') }),
  z.object({ type: z.literal('job'), jobId: z.string(), kind: JobKindSchema }),
]);
export type DebugQueueItem = z.infer<typeof DebugQueueItemSchema>;

export const DebugQueueSnapshotSchema = z.object({
  instanceId: z.string(),
  running: DebugQueueItemSchema.nullable(),
  waiting: z.array(DebugQueueItemSchema),
});
export type DebugQueueSnapshot = z.infer<typeof DebugQueueSnapshotSchema>;

export const DebugQueuesResponseSchema = z.array(DebugQueueSnapshotSchema);
export type DebugQueuesResponse = z.infer<typeof DebugQueuesResponseSchema>;

/** Docker inspect fields differ between Engine 28 and 29; the record is passed through. */
export const DebugRuntimeResponseSchema = z.record(z.string(), z.unknown());
export type DebugRuntimeResponse = z.infer<typeof DebugRuntimeResponseSchema>;

export const DebugCoreConfigSchema = z.object({
  coreId: z.string(),
  dataDir: z.string(),
  bind: z.string(),
  port: z.number().int(),
  allow: z.string(),
  publicHost: z.string(),
  gameBind: z.string(),
  timeZone: z.string(),
  defaultMemoryLimit: z.string(),
  autoStopHours: z.number(),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']),
  dockerSocket: z.string(),
  adaptersDir: z.string(),
  version: z.string(),
  revision: z.string(),
});
export type DebugCoreConfig = z.infer<typeof DebugCoreConfigSchema>;

export const DebugConfigResponseSchema = z.object({
  config: DebugCoreConfigSchema,
  adapters: z.array(AdapterSummarySchema),
});
export type DebugConfigResponse = z.infer<typeof DebugConfigResponseSchema>;

export const DoctorCheckSchema = z.object({
  id: z.string(),
  status: z.enum(['ok', 'warn', 'fail']),
  detail: z.string(),
  fix: z.string().optional(),
});
export type DoctorCheck = z.infer<typeof DoctorCheckSchema>;

export const DebugDoctorResponseSchema = z.array(DoctorCheckSchema);
export type DebugDoctorResponse = z.infer<typeof DebugDoctorResponseSchema>;

export const DebugLogLevelSchema = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
export type DebugLogLevel = z.infer<typeof DebugLogLevelSchema>;

export const DebugLogsQuerySchema = z.object({
  instanceId: z.string().min(1).optional(),
  jobId: z.string().min(1).optional(),
  level: DebugLogLevelSchema.optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(200),
});
export type DebugLogsQuery = z.infer<typeof DebugLogsQuerySchema>;

export const DebugLogEntrySchema = z.record(z.string(), z.unknown());
export type DebugLogEntry = z.infer<typeof DebugLogEntrySchema>;

export const DebugLogsResponseSchema = z.array(DebugLogEntrySchema);
export type DebugLogsResponse = z.infer<typeof DebugLogsResponseSchema>;
