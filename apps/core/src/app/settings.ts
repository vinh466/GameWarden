import type { AdapterManifest } from '@gamewarden/contracts';
import { z } from 'zod';

import { AppError } from './errors.ts';

type AdapterSetting = AdapterManifest['settings'][number];

export type SettingValue = string | number | boolean;

function baseSchema(setting: AdapterSetting): z.ZodType<SettingValue> {
  switch (setting.type) {
    case 'string': {
      let schema = z.string();
      if (setting.maxLength !== undefined) schema = schema.max(setting.maxLength);
      return schema;
    }
    case 'integer':
    case 'number': {
      let schema = setting.type === 'integer' ? z.number().int() : z.number();
      if (setting.min !== undefined) schema = schema.min(setting.min);
      if (setting.max !== undefined) schema = schema.max(setting.max);
      return schema;
    }
    case 'boolean':
      return z.boolean();
    case 'enum': {
      const values = (setting.options ?? []).map((option) => option.value);
      return z.string().refine((value) => values.includes(value), `must be one of: ${values.join(', ')}`);
    }
  }
}

/** Zod schema of an adapter's `settings[]`: types, bounds, options, required; unknown keys are refused. */
export function buildSettingsSchema(adapter: AdapterManifest): z.ZodType<Record<string, SettingValue>> {
  const shape: Record<string, z.ZodType> = {};
  for (const setting of adapter.settings) {
    const base = baseSchema(setting);
    if (setting.default !== undefined) shape[setting.key] = base.default(setting.default);
    else if (setting.required === true) shape[setting.key] = base;
    else shape[setting.key] = base.optional();
  }
  return z.strictObject(shape) as z.ZodType<Record<string, SettingValue>>;
}

export interface SettingsIssue {
  path: string;
  message: string;
}

/** Values with defaults filled, or `AppError('invalid')` whose `details.issues` paths are `settings.<key>`. */
export function validateSettings(adapter: AdapterManifest, input: unknown): Record<string, SettingValue> {
  const result = buildSettingsSchema(adapter).safeParse(input ?? {});
  if (result.success) return result.data;
  const issues: SettingsIssue[] = result.error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ path: `settings.${key}`, message: 'unknown setting' }));
    }
    return [{ path: ['settings', ...issue.path.map(String)].join('.'), message: issue.message }];
  });
  throw new AppError('invalid', `Invalid settings: ${issues.map((i) => `${i.path} ${i.message}`).join('; ')}`, {
    issues,
  });
}
