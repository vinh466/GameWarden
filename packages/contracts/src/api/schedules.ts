import { z } from 'zod';

export const ScheduleKindSchema = z.enum(['restart', 'update-check']);
export type ScheduleKind = z.infer<typeof ScheduleKindSchema>;

export const TimeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a 24-hour HH:MM time')
  .meta({ description: 'Daily local time, 24-hour HH:MM.' });

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const TimeZoneSchema = z
  .string()
  .min(1)
  .refine(isValidTimeZone, { message: 'must be a valid IANA time zone' })
  .meta({ description: 'IANA time zone name, stored and returned as given.' });

export const ScheduleViewSchema = z.object({
  kind: ScheduleKindSchema,
  enabled: z.boolean(),
  timeOfDay: TimeOfDaySchema.nullable(),
  intervalMinutes: z.number().int().nullable(),
  timeZone: z.string(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
});
export type ScheduleView = z.infer<typeof ScheduleViewSchema>;

export const ScheduleListResponseSchema = z.object({
  schedules: z.array(ScheduleViewSchema),
});
export type ScheduleListResponse = z.infer<typeof ScheduleListResponseSchema>;

export const ScheduleParamsSchema = z.object({
  id: z.string().min(1),
  kind: ScheduleKindSchema,
});
export type ScheduleParams = z.infer<typeof ScheduleParamsSchema>;

export const UpdateScheduleRequestSchema = z.strictObject({
  enabled: z.boolean(),
  timeOfDay: TimeOfDaySchema.optional(),
  timeZone: TimeZoneSchema.optional(),
  intervalMinutes: z.number().int().min(15).max(1440).optional(),
});
export type UpdateScheduleRequest = z.infer<typeof UpdateScheduleRequestSchema>;

export const ScheduleResponseSchema = z.object({
  schedule: ScheduleViewSchema,
});
export type ScheduleResponse = z.infer<typeof ScheduleResponseSchema>;
