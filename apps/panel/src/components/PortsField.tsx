import { NumberInput, Stack } from '@mantine/core';

import { useT } from '../i18n/index.ts';
import type { FieldErrors, PortValues, PublishedPort } from '../lib/settings-form.ts';

export interface PortsFieldProps {
  ports: readonly PublishedPort[];
  values: PortValues;
  errors: FieldErrors;
  onChange: (name: string, value: number | string) => void;
  disabled?: boolean;
}

export function PortsField({ ports, values, errors, onChange, disabled = false }: PortsFieldProps) {
  const t = useT();

  return (
    <Stack gap="sm">
      {ports.map((port) => {
        const value = values[port.name];
        return (
          <NumberInput
            key={port.name}
            id={`port-${port.name}`}
            label={t('create.portLabel', { name: port.name, protocol: port.protocol })}
            placeholder={t('create.portPlaceholder', { default: port.default })}
            error={errors[`ports.${port.name}`]}
            value={typeof value === 'number' || typeof value === 'string' ? value : ''}
            min={1}
            max={65535}
            allowDecimal={false}
            clampBehavior="none"
            disabled={disabled}
            onChange={(next) => {
              if (typeof next !== 'bigint') onChange(port.name, next);
            }}
          />
        );
      })}
    </Stack>
  );
}
