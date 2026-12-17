import { z } from 'zod';

import { ActivityRowSchema } from '../events.ts';

export const ListActivityQuerySchema = z.object({
  instanceId: z.string().min(1).optional(),
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListActivityQuery = z.infer<typeof ListActivityQuerySchema>;

export const ActivityListResponseSchema = z.object({
  activity: z.array(ActivityRowSchema),
});
export type ActivityListResponse = z.infer<typeof ActivityListResponseSchema>;
