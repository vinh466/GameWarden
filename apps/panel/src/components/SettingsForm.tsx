import { NumberInput, Select, Stack, Switch, TextInput } from '@mantine/core';

import type { FieldErrors, FieldValue, FormField, FormValues } from '../lib/settings-form.ts';

export interface SettingsFormProps {
  fields: readonly FormField[];
  values: FormValues;
  errors: FieldErrors;
  onChange: (key: string, value: FieldValue) => void;
  disabled?: boolean;
}

function asText(value: FieldValue): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function SettingsForm({ fields, values, errors, onChange, disabled = false }: SettingsFormProps) {
  return (
    <Stack gap="sm">
      {fields.map((field) => {
        const id = `setting-${field.key}`;
        const error = errors[`settings.${field.key}`];
        const description = field.help;
        const value = values[field.key];

        switch (field.kind) {
          case 'text':
            return (
              <TextInput
                key={field.key}
                id={id}
                label={field.label}
                description={description}
                error={error}
                value={asText(value)}
                maxLength={field.maxLength}
                required={field.required}
                disabled={disabled}
                onChange={(event) => onChange(field.key, event.currentTarget.value)}
              />
            );
          case 'number':
            return (
              <NumberInput
                key={field.key}
                id={id}
                label={field.label}
                description={description}
                error={error}
                value={typeof value === 'number' || typeof value === 'string' ? value : ''}
                {...(field.min !== undefined ? { min: field.min } : {})}
                {...(field.max !== undefined ? { max: field.max } : {})}
                {...(field.integer ? { step: 1 } : {})}
                allowDecimal={!field.integer}
                clampBehavior="none"
                required={field.required}
                disabled={disabled}
                onChange={(next) => {
                  if (typeof next !== 'bigint') onChange(field.key, next);
                }}
              />
            );
          case 'switch':
            return (
              <Switch
                key={field.key}
                id={id}
                label={field.label}
                description={description}
                error={error}
                checked={value === true}
                disabled={disabled}
                onChange={(event) => onChange(field.key, event.currentTarget.checked)}
              />
            );
          case 'select':
            return (
              <Select
                key={field.key}
                id={id}
                label={field.label}
                description={description}
                error={error}
                data={field.options ?? []}
                value={typeof value === 'string' && value !== '' ? value : null}
                clearable={!field.required}
                required={field.required}
                disabled={disabled}
                onChange={(next) => onChange(field.key, next ?? '')}
              />
            );
        }
      })}
    </Stack>
  );
}
