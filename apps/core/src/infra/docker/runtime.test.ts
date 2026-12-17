import { describe, expect, it } from 'vitest';
import { portsFromBindings, toDockerSince } from './runtime.ts';

describe('portsFromBindings', () => {
  it('maps declared bindings to used host ports with the protocol from the key', () => {
    const bindings = {
      '8080/tcp': [
        { HostIp: '127.0.0.1', HostPort: '18080' },
        { HostIp: '127.0.0.1', HostPort: '18081' },
      ],
      '2456/udp': [{ HostIp: '', HostPort: '2456' }],
      '9000/tcp': [
        { HostIp: '127.0.0.1', HostPort: '' },
        { HostIp: '127.0.0.1', HostPort: '0' },
      ],
      '9001/sctp': [{ HostIp: '127.0.0.1', HostPort: '9001' }],
    };
    expect(portsFromBindings(bindings, 'gw-test-holder')).toEqual([
      { port: 18080, protocol: 'tcp', holder: 'gw-test-holder' },
      { port: 18081, protocol: 'tcp', holder: 'gw-test-holder' },
      { port: 2456, protocol: 'udp', holder: 'gw-test-holder' },
    ]);
  });

  it('returns no ports for missing or empty bindings', () => {
    expect(portsFromBindings(undefined, 'h')).toEqual([]);
    expect(portsFromBindings(null, 'h')).toEqual([]);
    expect(portsFromBindings({}, 'h')).toEqual([]);
  });
});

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
