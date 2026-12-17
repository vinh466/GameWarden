import { randomInt } from 'node:crypto';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** A random base62 secret of `length` characters, drawn without modulo bias from the system CSPRNG. */
export function generateSecret(length: number): string {
  if (!Number.isInteger(length) || length < 1) throw new RangeError('secret length must be a positive integer');
  let result = '';
  for (let i = 0; i < length; i += 1) result += BASE62.charAt(randomInt(BASE62.length));
  return result;
}
