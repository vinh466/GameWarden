import type { SettingValue } from '@gamewarden/contracts';

import { toRequestValues, type FormField, type FormValue, type FormValues } from './settings-form.ts';

export interface ChangedSettings {
  changed: Record<string, FormValue>;
  invalid: string[];
}

export type SettingValues = Readonly<Record<string, SettingValue>>;

/** Form values for editing: the instance's current setting, else the manifest default, else empty. */
export function formValuesFromSettings(fields: readonly FormField[], settings: SettingValues): FormValues {
  const values: FormValues = {};
  for (const field of fields) {
    const current = settings[field.key];
    if (current !== undefined) values[field.key] = current;
    else if (field.default !== undefined) values[field.key] = field.default;
    else if (field.kind === 'switch') values[field.key] = undefined;
    else values[field.key] = '';
  }
  return values;
}

/** The PATCH settings payload: converted request values that differ from the instance's current settings. */
export function changedSettings(
  fields: readonly FormField[],
  values: FormValues,
  current: SettingValues,
): ChangedSettings {
  const { settings, invalid } = toRequestValues(fields, values);
  const changed: Record<string, FormValue> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (current[key] !== value) changed[key] = value;
  }
  // toRequestValues drops empty values so Core fills defaults on create; for PATCH an empty string setting is
  // an explicit change when the instance currently has a non-empty value.
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== undefined && value !== null) continue;
    if (fieldByKey.get(key)?.kind !== 'text') continue;
    const currentValue = current[key];
    if (typeof currentValue === 'string' && currentValue !== '') changed[key] = '';
  }
  return { changed, invalid };
}
