import { describe, expect, it } from 'vitest';
import { toDockerSince } from './runtime.ts';

describe('toDockerSince', () => {
  it('converts RFC 3339 to unix seconds and keeps nanoseconds exactly as a string', () => {
    const seconds = Date.UTC(2026, 11, 17, 8, 10, 30) / 1000;
    expect(toDockerSince('2026-12-17T08:10:30.123456789Z')).toBe(`${seconds}.123456789`);
    expect(toDockerSince('2026-12-17T08:10:30.5Z')).toBe(`${seconds}.500000000`);
    expect(toDockerSince('2026-12-17T08:10:30Z')).toBe(`${seconds}.000000000`);
  });

  it('rejects text that is not RFC 3339 UTC', () => {
    expect(() => toDockerSince('2026-12-17 08:10:30')).toThrow();
    expect(() => toDockerSince('1797495030.123')).toThrow();
  });
});
