import { z } from 'zod';

import { InstanceSummarySchema } from '../events.ts';

export const SettingValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type SettingValue = z.infer<typeof SettingValueSchema>;

export const MemoryLimitSchema = z.string().regex(/^\d+[mg]$/, 'must match ^\\d+[mg]$');

export const InstanceIdParamsSchema = z.object({
  id: z.string().min(1),
});
export type InstanceIdParams = z.infer<typeof InstanceIdParamsSchema>;

export const InstanceActionParamsSchema = z.object({
  id: z.string().min(1),
  action: z.enum(['start', 'stop', 'restart', 'install', 'update-image']),
});
export type InstanceActionParams = z.infer<typeof InstanceActionParamsSchema>;

export const CreateInstanceRequestSchema = z.strictObject({
  name: z.string().min(1),
  adapterId: z.string().min(1),
  ports: z.record(z.string(), z.number().int().min(1).max(65535)).optional(),
  settings: z.record(z.string(), SettingValueSchema).optional(),
  secrets: z.record(z.string(), z.string()).optional(),
  startAfterInstall: z.boolean().optional(),
  memoryLimit: MemoryLimitSchema.optional(),
});
export type CreateInstanceRequest = z.infer<typeof CreateInstanceRequestSchema>;

export const UpdateInstanceRequestSchema = z
  .strictObject({
    settings: z.record(z.string(), SettingValueSchema).optional(),
    ports: z.record(z.string(), z.number().int().min(1).max(65535)).optional(),
    memoryLimit: MemoryLimitSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'nothing to change' });
export type UpdateInstanceRequest = z.infer<typeof UpdateInstanceRequestSchema>;

export const DeleteInstanceRequestSchema = z.strictObject({
  purge: z.boolean(),
  confirmName: z.string().optional(),
});
export type DeleteInstanceRequest = z.infer<typeof DeleteInstanceRequestSchema>;

export const InstanceListResponseSchema = z.object({
  instances: z.array(InstanceSummarySchema),
});
export type InstanceListResponse = z.infer<typeof InstanceListResponseSchema>;

export const InstanceResponseSchema = z.object({
  instance: InstanceSummarySchema,
});
export type InstanceResponse = z.infer<typeof InstanceResponseSchema>;

export const CreateInstanceResponseSchema = z.object({
  instance: InstanceSummarySchema,
  jobId: z.string(),
});
export type CreateInstanceResponse = z.infer<typeof CreateInstanceResponseSchema>;

export const SecretKeySchema = z.object({
  key: z.string(),
  env: z.string().nullable(),
});
export type SecretKey = z.infer<typeof SecretKeySchema>;

export const InstanceDetailSchema = InstanceSummarySchema.extend({
  settings: z.record(z.string(), SettingValueSchema),
  secretKeys: z.array(SecretKeySchema),
  crash: z.object({
    count: z.number().int(),
    nextRestartAt: z.string().nullable(),
    lastExitCode: z.number().int().nullable(),
    lastExitAt: z.string().nullable(),
  }),
  faultedReason: z.string().nullable(),
  installedAt: z.string().nullable(),
  buildId: z.string().nullable(),
  memoryLimit: z.string().nullable(),
  /** The adapter pins a newer image than the instance runs (forward only, by semver). */
  imageUpdateAvailable: z.boolean(),
  /** `available`: a newer pin; `older`: the adapter pins an older image; `none`: same, another repository, or no adapter. */
  imageUpdate: z.enum(['available', 'older', 'none']),
  /** The image the adapter pins now; null when the adapter is not loaded. */
  adapterImage: z.string().nullable(),
  /** The newest `update-image` job's failure (`rolled-back`, `rollback-failed`, …); null after a successful update. */
  lastImageUpdateError: z.object({ code: z.string(), message: z.string(), at: z.string().nullable() }).nullable(),
  console: z.object({ stdin: z.boolean() }),
  /** When `GW_AUTO_STOP_HOURS` stops the instance; null when off or not meant to run. */
  autoStopAt: z.string().nullable(),
});
export type InstanceDetail = z.infer<typeof InstanceDetailSchema>;

export const InstanceDetailResponseSchema = z.object({
  instance: InstanceDetailSchema,
});
export type InstanceDetailResponse = z.infer<typeof InstanceDetailResponseSchema>;

export const RevealSecretParamsSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
});
export type RevealSecretParams = z.infer<typeof RevealSecretParamsSchema>;

export const RevealSecretResponseSchema = z.object({
  value: z.string(),
});
export type RevealSecretResponse = z.infer<typeof RevealSecretResponseSchema>;

export const JobIdResponseSchema = z.object({
  jobId: z.string(),
});
export type JobIdResponse = z.infer<typeof JobIdResponseSchema>;
