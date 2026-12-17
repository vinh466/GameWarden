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

export function redact<T>(value: T): T {
  if (typeof value === 'string') {
    return replaceSecrets(value) as T;
  }
  if (Array.isArray(value)) {
    const items = value as unknown[];
    return items.map((item) => redact(item)) as T;
  }
  if (value !== null && typeof value === 'object' && isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) ? MASK : redact(entry);
    }
    return result as T;
  }
  return value;
}

export class AppError extends Error {
  code: string;
  details?: unknown;

  constructor(code: string, message: string = code, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}
