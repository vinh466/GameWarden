import { z } from 'zod';

import { AdapterManifestSchema } from '../adapter.ts';

export const AdapterSourceSchema = z.enum(['builtin', 'local']);
export type AdapterSource = z.infer<typeof AdapterSourceSchema>;

export const AdapterIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type AdapterIssue = z.infer<typeof AdapterIssueSchema>;

export const AdapterSupportLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3']);

export const AdapterSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  supportLevel: AdapterSupportLevelSchema.nullable(),
  source: AdapterSourceSchema,
  valid: z.boolean(),
  errors: z.array(AdapterIssueSchema),
});
export type AdapterSummary = z.infer<typeof AdapterSummarySchema>;

export const AdapterListResponseSchema = z.object({
  adapters: z.array(AdapterSummarySchema),
});
export type AdapterListResponse = z.infer<typeof AdapterListResponseSchema>;

export const AdapterDetailSchema = AdapterSummarySchema.extend({
  manifest: AdapterManifestSchema.nullable(),
});
export type AdapterDetail = z.infer<typeof AdapterDetailSchema>;

export const AdapterDetailResponseSchema = z.object({
  adapter: AdapterDetailSchema,
});
export type AdapterDetailResponse = z.infer<typeof AdapterDetailResponseSchema>;

export const AdapterIdParamsSchema = z.object({
  id: z.string().min(1),
});
export type AdapterIdParams = z.infer<typeof AdapterIdParamsSchema>;
