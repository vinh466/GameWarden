import { describe, expect, it } from 'vitest';

import { canRevokeToken, normalizeTokenName, tokenNameProblem, TOKEN_NAME_MAX_LENGTH } from './tokens.ts';

describe('token form rules', () => {
  it('requires a non-blank name after trimming', () => {
    expect(normalizeTokenName('  agent  ')).toBe('agent');
    expect(tokenNameProblem('')).toBe('required');
    expect(tokenNameProblem('   ')).toBe('required');
  });

  it('accepts names up to 64 characters and rejects longer ones', () => {
    expect(TOKEN_NAME_MAX_LENGTH).toBe(64);
    expect(tokenNameProblem('a'.repeat(64))).toBeNull();
    expect(tokenNameProblem('a'.repeat(65))).toBe('too-long');
    expect(tokenNameProblem(`  ${'a'.repeat(64)}  `)).toBeNull();
  });
});

describe('canRevokeToken', () => {
  it('offers revoke only while the token has no revokedAt', () => {
    expect(canRevokeToken({ revokedAt: null })).toBe(true);
    expect(canRevokeToken({ revokedAt: '2026-12-18T10:00:00.000Z' })).toBe(false);
  });
});
