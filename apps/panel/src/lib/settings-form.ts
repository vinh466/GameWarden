import type { AdapterManifest } from '@gamewarden/contracts';

import type { Language, TFunction } from '../i18n/index.ts';

export type FormFieldKind = 'text' | 'number' | 'switch' | 'select';
export type FormValue = string | number | boolean;
export type FieldValue = FormValue | null | undefined;
export type FormValues = Record<string, FieldValue>;
export type PortValues = Record<string, number | string | null | undefined>;
export type FieldErrors = Record<string, string>;

export interface FormFieldOption {
  value: string;
  label: string;
}

export interface FormField {
  key: string;
  kind: FormFieldKind;
  label: string;
  help: string | undefined;
  min: number | undefined;
  max: number | undefined;
  maxLength: number | undefined;
  options: FormFieldOption[] | undefined;
  default: FormValue | undefined;
  required: boolean;
  integer: boolean;
}

export interface FieldIssue {
  path: string;
  message: string;
}

export interface MappedFieldIssues {
  fields: FieldErrors;
  form: string[];
}

export interface RequestValuesResult {
  settings: Record<string, FormValue>;
  /** Field keys whose number-kind input is not a finite number. */
  invalid: string[];
}

export type PublishedPort = AdapterManifest['ports'][number];
export type ManualSecret = AdapterManifest['secrets'][number];

export type InstanceNameProblem = 'required' | 'pattern' | 'reserved';
export type NumberProblem = 'not-number' | 'not-integer' | 'too-small' | 'too-large';

export interface PortConflictDetails {
  port: number;
  protocol: 'tcp' | 'udp';
  holder: string;
}

export interface PortConflictMatch extends PortConflictDetails {
  key: string;
  name: string;
}

export const INSTANCE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const RESERVED_INSTANCE_NAMES: readonly string[] = ['new'];
export const MIN_SECRET_LENGTH = 8;

function fieldKind(type: AdapterManifest['settings'][number]['type']): FormFieldKind {
  switch (type) {
    case 'string':
      return 'text';
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'switch';
    case 'enum':
      return 'select';
  }
}

/** The settings form model for one adapter: settings only, with labels in the active language. */
export function formModel(adapter: AdapterManifest, lang: Language): FormField[] {
  return adapter.settings.map((setting) => ({
    key: setting.key,
    kind: fieldKind(setting.type),
    label: setting.label[lang],
    help: setting.help?.[lang],
    min: setting.min,
    max: setting.max,
    maxLength: setting.maxLength,
    options: setting.options?.map((option) => ({ value: option.value, label: option.label[lang] })),
    default: setting.default,
    required: setting.required === true,
    integer: setting.type === 'integer',
  }));
}

/** The adapter ports that are published on the host, in manifest order. */
export function publishedPorts(adapter: AdapterManifest): PublishedPort[] {
  return adapter.ports.filter((port) => port.publish);
}

/** Secrets the Operator enters by hand (the adapter has no generate rule for them). */
export function manualSecrets(adapter: AdapterManifest): ManualSecret[] {
  return adapter.secrets.filter((secret) => secret.generate === undefined);
}

/** Values to start a settings form with: each default, or an empty field when there is none. */
export function initialSettingValues(fields: readonly FormField[]): FormValues {
  const values: FormValues = {};
  for (const field of fields) {
    if (field.default !== undefined) values[field.key] = field.default;
    else if (field.kind === 'switch') values[field.key] = undefined;
    else values[field.key] = '';
  }
  return values;
}

function isEmptyNumberInput(value: FieldValue): boolean {
  if (value === undefined || value === null || value === '') return true;
  return typeof value === 'string' && value.trim() === '';
}

/** A number-kind field value as a finite number, or undefined when empty or not a finite number. */
export function parseSettingNumber(value: FieldValue): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** The first number rule a raw field value breaks, or undefined when it is valid (or not a number field). */
export function numberFieldProblem(field: FormField, value: FieldValue): NumberProblem | undefined {
  if (field.kind !== 'number') return undefined;
  if (isEmptyNumberInput(value)) return undefined;
  const parsed = parseSettingNumber(value);
  if (parsed === undefined) return 'not-number';
  if (field.integer && !Number.isInteger(parsed)) return 'not-integer';
  if (field.min !== undefined && parsed < field.min) return 'too-small';
  if (field.max !== undefined && parsed > field.max) return 'too-large';
  return undefined;
}

export function numberProblemMessage(t: TFunction, field: FormField, problem: NumberProblem): string {
  switch (problem) {
    case 'not-number':
      return t('create.numberInvalid');
    case 'not-integer':
      return t('create.numberInteger');
    case 'too-small':
      return t('create.numberMin', { min: field.min ?? '' });
    case 'too-large':
      return t('create.numberMax', { max: field.max ?? '' });
  }
}

function isMissingRequiredValue(value: FieldValue): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

/** Required, numeric, integer and min/max errors for the settings fields, with translated messages. */
export function validateSettingValues(fields: readonly FormField[], values: FormValues, t: TFunction): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.kind === 'number') {
      if (field.required && isEmptyNumberInput(value)) {
        errors[`settings.${field.key}`] = t('create.required');
        continue;
      }
      const problem = numberFieldProblem(field, value);
      if (problem !== undefined) errors[`settings.${field.key}`] = numberProblemMessage(t, field, problem);
      continue;
    }
    if (field.required && isMissingRequiredValue(value)) {
      errors[`settings.${field.key}`] = t('create.required');
    }
  }
  return errors;
}

/**
 * Settings to send to Core: number-kind values become finite numbers, empty values are left out so Core fills
 * defaults, and non-finite number input is reported in `invalid` rather than sent.
 */
export function toRequestValues(fields: readonly FormField[], values: FormValues): RequestValuesResult {
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));
  const settings: Record<string, FormValue> = {};
  const invalid: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    const field = fieldByKey.get(key);
    if (field?.kind === 'number') {
      if (isEmptyNumberInput(value)) continue;
      const parsed = parseSettingNumber(value);
      if (parsed === undefined) {
        invalid.push(key);
        continue;
      }
      settings[key] = parsed;
      continue;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    settings[key] = value;
  }
  return { settings, invalid };
}

/**
 * Maps Core's `{ path, message }` issues to known field error keys; issues for unknown paths and empty paths go
 * to `form` so nothing is lost.
 */
export function issuesToFieldErrors(issues: readonly FieldIssue[], knownPaths: Iterable<string>): MappedFieldIssues {
  const known = new Set(knownPaths);
  const fields: FieldErrors = {};
  const form: string[] = [];
  for (const issue of issues) {
    if (known.has(issue.path)) fields[issue.path] = issue.message;
    else form.push(issue.message);
  }
  return { fields, form };
}

export function validateInstanceName(name: string): InstanceNameProblem | null {
  if (name.length === 0) return 'required';
  if (RESERVED_INSTANCE_NAMES.includes(name)) return 'reserved';
  if (!INSTANCE_NAME_PATTERN.test(name)) return 'pattern';
  return null;
}

export function isValidSecret(value: string): boolean {
  return value.length === 0 || value.length >= MIN_SECRET_LENGTH;
}

/** A typed port as a number when it is a whole port from 1 to 65535; empty or bad input is undefined. */
export function parsePortValue(value: PortValues[string]): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const port = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return port;
}

/** The request's `ports` map: only the ports the Operator typed, keyed by adapter port name. */
export function toPortRequestValues(values: PortValues): Record<string, number> {
  const ports: Record<string, number> = {};
  for (const [name, value] of Object.entries(values)) {
    const port = parsePortValue(value);
    if (port !== undefined) ports[name] = port;
  }
  return ports;
}

/** Reads a `port-conflict` error's `details` when it has the shape Core sends. */
export function parsePortConflict(details: unknown): PortConflictDetails | undefined {
  if (typeof details !== 'object' || details === null) return undefined;
  const record = details as { port?: unknown; protocol?: unknown; holder?: unknown };
  if (typeof record.port !== 'number' || !Number.isInteger(record.port)) return undefined;
  if (record.protocol !== 'tcp' && record.protocol !== 'udp') return undefined;
  if (typeof record.holder !== 'string' || record.holder.length === 0) return undefined;
  return { port: record.port, protocol: record.protocol, holder: record.holder };
}

export interface LeftoverResource {
  kind: 'container' | 'volume';
  resource: string;
}

/** Reads a `name-taken` error's `details` when a leftover container or volume holds the name (REQ-OPS-007). */
export function parseLeftoverResource(details: unknown): LeftoverResource | undefined {
  if (typeof details !== 'object' || details === null) return undefined;
  const record = details as { kind?: unknown; resource?: unknown };
  if (record.kind !== 'container' && record.kind !== 'volume') return undefined;
  if (typeof record.resource !== 'string' || record.resource.length === 0) return undefined;
  return { kind: record.kind, resource: record.resource };
}

/** Maps a `port-conflict` to the published field whose typed number and protocol match. */
export function matchPortConflict(
  adapter: AdapterManifest,
  values: PortValues,
  details: unknown,
): PortConflictMatch | undefined {
  const conflict = parsePortConflict(details);
  if (conflict === undefined) return undefined;
  const typed = toPortRequestValues(values);
  const port = publishedPorts(adapter).find(
    (entry) => entry.protocol === conflict.protocol && typed[entry.name] === conflict.port,
  );
  if (port === undefined) return undefined;
  return {
    key: `ports.${port.name}`,
    name: port.name,
    port: conflict.port,
    protocol: conflict.protocol,
    holder: conflict.holder,
  };
}
