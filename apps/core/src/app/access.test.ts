import { describe, expect, it } from 'vitest';

import { LOGIN_THROTTLE_MAX_ENTRIES, LOGIN_THROTTLE_WINDOW_MS, LoginThrottle, throttleKey } from './access.ts';
import { AppError } from './errors.ts';

const t0 = new Date('2026-01-01T00:00:00.000Z');

function expectThrottled(fn: () => void): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe('too-many-attempts');
}

describe('login throttle', () => {
  it('keys IPv6 addresses by their /64 prefix and folds IPv4-mapped addresses', () => {
    expect(throttleKey('192.168.1.10')).toBe('192.168.1.10');
    expect(throttleKey('::ffff:192.168.1.10')).toBe('192.168.1.10');
    expect(throttleKey('::ffff:c0a8:10a')).toBe('192.168.1.10');
    expect(throttleKey('2001:db8:1:2::1')).toBe('2001:db8:1:2/64');
    expect(throttleKey('2001:0db8:0001:0002:ffff::2')).toBe(throttleKey('2001:db8:1:2::1'));
    expect(throttleKey('2001:db8:1:3::1')).not.toBe(throttleKey('2001:db8:1:2::1'));
  });

  it('shares failures across one IPv6 /64 prefix', () => {
    const throttle = new LoginThrottle();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      throttle.reserve('2001:db8:1:2::1', t0);
    }

    expectThrottled(() => throttle.reserve('2001:0db8:0001:0002:abcd::2', t0));
    expect(() => throttle.reserve('2001:db8:1:3::1', t0)).not.toThrow();
  });

  it('sweeps entries older than the window on each check', () => {
    const throttle = new LoginThrottle();
    throttle.reserve('10.0.0.1', t0);
    throttle.reserve('10.0.0.2', t0);
    expect(throttle.size).toBe(2);

    const later = new Date(t0.getTime() + LOGIN_THROTTLE_WINDOW_MS + 1);
    throttle.reserve('10.0.0.3', later);
    expect(throttle.size).toBe(1);
    expect(() => throttle.reserve('10.0.0.1', later)).not.toThrow();
  });

  it('caps the map at 10,000 entries and drops the oldest', () => {
    const throttle = new LoginThrottle();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      throttle.reserve('10.99.99.1', t0);
    }
    for (let index = 0; index < LOGIN_THROTTLE_MAX_ENTRIES; index += 1) {
      const address = `10.0.${(index >> 8) & 0xff}.${index & 0xff}`;
      throttle.reserve(address, t0);
    }
    expect(throttle.size).toBe(LOGIN_THROTTLE_MAX_ENTRIES);

    // The oldest saturated entry was evicted, so it starts a fresh window.
    expect(() => throttle.reserve('10.99.99.1', t0)).not.toThrow();

    const recent = `10.0.${((LOGIN_THROTTLE_MAX_ENTRIES - 1) >> 8) & 0xff}.${(LOGIN_THROTTLE_MAX_ENTRIES - 1) & 0xff}`;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      throttle.reserve(recent, t0);
    }
    expectThrottled(() => throttle.reserve(recent, t0));
  });

  it('clears the count on success', () => {
    const throttle = new LoginThrottle();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      throttle.reserve('10.0.0.1', t0);
    }
    expectThrottled(() => throttle.reserve('10.0.0.1', t0));
    throttle.clear('10.0.0.1');
    expect(() => throttle.reserve('10.0.0.1', t0)).not.toThrow();
  });
});
