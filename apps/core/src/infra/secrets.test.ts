import { describe, expect, it } from 'vitest';

import { generateSecret } from './secrets.ts';

describe('generateSecret', () => {
  it('has the requested length and only base62 characters', () => {
    for (const length of [1, 8, 24, 64]) expect(generateSecret(length)).toMatch(new RegExp(`^[0-9A-Za-z]{${length}}$`));
  });

  it('does not repeat', () => {
    expect(new Set(Array.from({ length: 50 }, () => generateSecret(16))).size).toBe(50);
  });

  it('refuses a bad length', () => {
    expect(() => generateSecret(0)).toThrow(RangeError);
  });
});
