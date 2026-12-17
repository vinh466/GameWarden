import { describe, expect, it } from 'vitest';

import { randomId, slugify } from './ids.ts';

describe('slugify', () => {
  it('lowercases and replaces runs of invalid characters with a hyphen', () => {
    expect(slugify('Palworld Main!')).toBe('palworld-main');
  });

  it('caps the result at 32 characters', () => {
    expect(slugify('A'.repeat(64))).toHaveLength(32);
  });
});

describe('randomId', () => {
  it('returns 16 base32 characters and two calls differ', () => {
    const first = randomId();
    const second = randomId();

    expect(first).toMatch(/^[a-z2-7]{16}$/);
    expect(second).toMatch(/^[a-z2-7]{16}$/);
    expect(first).not.toBe(second);
  });
});
