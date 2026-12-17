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
  return { changed, invalid };
}
