import { describe, expect, it } from 'vitest';

import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from './passwords.ts';

describe('passwords and token helpers', () => {
  it('hashes with the scrypt$16384$8$1$ salt and key format and verifies', async () => {
    const hash = await hashPassword('correct-horse-battery');

    const parts = hash.split('$');
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(['scrypt', '16384', '8', '1']);
    expect(Buffer.from(parts[4] ?? '', 'base64')).toHaveLength(16);
    expect(Buffer.from(parts[5] ?? '', 'base64')).toHaveLength(64);
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('uses a random salt so the same password hashes differently', async () => {
    const first = await hashPassword('same-password-123');
    const second = await hashPassword('same-password-123');

    expect(first).not.toBe(second);
    expect(await verifyPassword('same-password-123', first)).toBe(true);
    expect(await verifyPassword('same-password-123', second)).toBe(true);
  });

  it('rejects malformed stored hashes without throwing', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$16384$8$1$notbase64$$')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$0$8$1$c2FsdA==$aGFzaA==')).toBe(false);
  });

  it('hashes sha256 as lowercase hex', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('generates setup tokens, API tokens, session tokens and passwords in the documented formats', () => {
    const setup = generateSetupToken();
    expect(setup).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(generateSetupToken()).not.toBe(setup);

    expect(generateApiToken()).toMatch(/^gw_[A-Za-z0-9]{32}$/);

    const session = generateSessionToken();
    expect(session).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(session, 'base64url')).toHaveLength(32);

    expect(generatePassword()).toMatch(/^[A-Za-z0-9]{20}$/);
  });
});
