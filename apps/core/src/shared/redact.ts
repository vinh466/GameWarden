const MIN_SECRET_LENGTH = 6;
const MASK = '••••';
const SENSITIVE_KEY = /password|secret|token/i;

const secrets = new Set<string>();

export function registerSecret(value: string): void {
  if (value.length >= MIN_SECRET_LENGTH) {
    secrets.add(value);
  }
}

function replaceSecrets(text: string): string {
  let result = text;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    result = result.split(secret).join(MASK);
  }
  return result;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

function transform<T>(value: T, maskKeys: boolean): T {
  if (typeof value === 'string') {
    return replaceSecrets(value) as T;
  }
  if (Array.isArray(value)) {
    const items = value as unknown[];
    return items.map((item) => transform(item, maskKeys)) as T;
  }
  if (value !== null && typeof value === 'object' && isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = maskKeys && SENSITIVE_KEY.test(key) ? MASK : transform(entry, maskKeys);
    }
    return result as T;
  }
  return value;
}

/** Logs and stored detail values: registered secret values plus values under password/secret/token keys. */
export function redact<T>(value: T): T {
  return transform(value, true);
}

/** API responses, events and MCP results: registered secret values only; field names are left alone. */
export function redactSecrets<T>(value: T): T {
  return transform(value, false);
}
