import { describe, expect, it } from 'vitest';

import { canonicalJson, specHash } from './spec-hash.ts';
import type { ContainerSpec } from './types.ts';

const spec: ContainerSpec = {
  image: 'ghcr.io/vinh466/gamewarden-valheim:latest',
  env: { SERVER_NAME: 'friends', WORLD_NAME: 'Midgard', PORT: '2456' },
  ports: [
    { host: 2456, container: 2456, protocol: 'udp', bindAddress: '10.8.0.1' },
    { host: 2457, container: 2457, protocol: 'udp', bindAddress: '10.8.0.1' },
  ],
  volumes: [
    { name: 'gamewarden-valheim-data', mountPath: '/data' },
    { name: 'gamewarden-valheim-config', mountPath: '/config' },
  ],
  memoryLimitBytes: 4 * 1024 * 1024 * 1024,
  stopTimeoutSec: 60,
  labels: { 'io.github.vinh466.gamewarden.instance': 'valheim-main' },
};

describe('specHash', () => {
  it('gives the same hash when the same spec has keys in another order', () => {
    const reordered: ContainerSpec = {
      labels: { 'io.github.vinh466.gamewarden.instance': 'valheim-main' },
      stopTimeoutSec: 60,
      memoryLimitBytes: 4 * 1024 * 1024 * 1024,
      volumes: [
        { mountPath: '/data', name: 'gamewarden-valheim-data' },
        { mountPath: '/config', name: 'gamewarden-valheim-config' },
      ],
      ports: [
        { bindAddress: '10.8.0.1', protocol: 'udp', container: 2456, host: 2456 },
        { bindAddress: '10.8.0.1', protocol: 'udp', container: 2457, host: 2457 },
      ],
      env: { PORT: '2456', SERVER_NAME: 'friends', WORLD_NAME: 'Midgard' },
      image: 'ghcr.io/vinh466/gamewarden-valheim:latest',
    };

    expect(specHash(reordered)).toBe(specHash(spec));
  });

  it('gives a different hash when one env value changes', () => {
    const changed: ContainerSpec = {
      ...spec,
      env: { ...spec.env, SERVER_NAME: 'strangers' },
    };

    expect(specHash(changed)).not.toBe(specHash(spec));
  });

  it('outputs 16 lowercase hex characters', () => {
    expect(specHash(spec)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('canonicalJson sorts object keys recursively and keeps array order', () => {
    expect(
      canonicalJson({
        b: { z: 1, a: 2 },
        a: [{ d: 4, c: 3 }, 'second'],
      }),
    ).toBe('{"a":[{"c":3,"d":4},"second"],"b":{"a":2,"z":1}}');
  });
});
