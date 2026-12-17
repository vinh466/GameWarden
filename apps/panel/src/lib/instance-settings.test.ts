import { describe, expect, it } from 'vitest';

import { changedSettings, formValuesFromSettings } from './instance-settings.ts';
import type { FormField } from './settings-form.ts';

const FIELDS: readonly FormField[] = [
  {
    key: 'world',
    kind: 'text',
    label: 'World name',
    help: undefined,
    min: undefined,
    max: undefined,
    maxLength: undefined,
    options: undefined,
    default: 'world',
    required: false,
    integer: false,
  },
  {
    key: 'tick',
    kind: 'number',
    label: 'Tick interval',
    help: undefined,
    min: 1,
    max: 3600,
    maxLength: undefined,
    options: undefined,
    default: 10,
    required: false,
    integer: true,
  },
  {
    key: 'enabled',
    kind: 'switch',
    label: 'Enabled',
    help: undefined,
    min: undefined,
    max: undefined,
    maxLength: undefined,
    options: undefined,
    default: true,
    required: false,
    integer: false,
  },
];

describe('formValuesFromSettings', () => {
  it('starts from the current settings, then defaults, then empty values', () => {
    const values = formValuesFromSettings(FIELDS, { world: 'friends', tick: 15 });

    expect(values).toEqual({ world: 'friends', tick: 15, enabled: true });
    expect(formValuesFromSettings(FIELDS, {})).toEqual({ world: 'world', tick: 10, enabled: true });
  });
});

describe('changedSettings', () => {
  it('returns no changed keys when the form still matches the current settings', () => {
    const current = { world: 'world', tick: 10, enabled: true };
    const values = formValuesFromSettings(FIELDS, current);

    expect(changedSettings(FIELDS, values, current)).toEqual({ changed: {}, invalid: [] });
  });

  it('compares converted values so an unchanged number typed as text is not sent', () => {
    const current = { world: 'world', tick: 10, enabled: true };
    const values = { ...formValuesFromSettings(FIELDS, current), tick: '10' };

    expect(changedSettings(FIELDS, values, current)).toEqual({ changed: {}, invalid: [] });
  });

  it('sends only the keys that changed, converted to their request values', () => {
    const current = { world: 'world', tick: 10, enabled: true };
    const values = { world: 'friends', tick: '25', enabled: true };

    expect(changedSettings(FIELDS, values, current)).toEqual({
      changed: { world: 'friends', tick: 25 },
      invalid: [],
    });
  });

  it('reports invalid number input instead of sending it', () => {
    const current = { world: 'world', tick: 10, enabled: true };
    const values = { ...formValuesFromSettings(FIELDS, current), tick: 'abc' };

    expect(changedSettings(FIELDS, values, current)).toEqual({ changed: {}, invalid: ['tick'] });
  });

  it('treats clearing a text setting to an empty string as a change and sends it', () => {
    const current = { world: 'friends', tick: 10, enabled: true };
    const values = { ...formValuesFromSettings(FIELDS, current), world: '' };

    expect(changedSettings(FIELDS, values, current)).toEqual({ changed: { world: '' }, invalid: [] });
  });

  it('does not treat an already-empty text setting as changed', () => {
    const current = { world: '', tick: 10, enabled: true };
    const values = formValuesFromSettings(FIELDS, current);

    expect(changedSettings(FIELDS, values, current)).toEqual({ changed: {}, invalid: [] });
  });
});
