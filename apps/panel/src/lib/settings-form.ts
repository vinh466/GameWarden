import type { AdapterManifest } from '@gamewarden/contracts';

import type { Language } from '../i18n/index.ts';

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

export type PublishedPort = AdapterManifest['ports'][number];
export type ManualSecret = AdapterManifest['secrets'][number];

export type InstanceNameProblem = 'required' | 'pattern' | 'reserved';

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
    else if (field.kind === 'switch') values[field.key] = false;
    else values[field.key] = '';
  }
  return values;
}

/** Settings to send to Core; leaves out empty optional fields so Core fills their defaults. */
export function toRequestValues(values: FormValues): Record<string, FormValue> {
  const settings: Record<string, FormValue> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    settings[key] = value;
  }
  return settings;
}

/** Maps Core's `{ path, message }` issues to field error keys (`name`, `settings.<key>`, ...). */
export function issuesToFieldErrors(issues: readonly FieldIssue[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    if (issue.path.length === 0) continue;
    errors[issue.path] = issue.message;
  }
  return errors;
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
