import { describe, expect, it } from 'vitest';
import { DockerError } from './client.ts';
import { DockerRuntime, portsFromBindings, toDockerSince } from './runtime.ts';
import type { DockerClient } from './types.ts';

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

describe('DockerRuntime.ensure memory limit (REQ-OPS-007)', () => {
  const spec = (memoryLimitBytes: number | null) => ({
    image: 'img:1',
    env: {},
    ports: [],
    volumes: [],
    memoryLimitBytes,
    stopTimeoutSec: 10,
    labels: {},
  });

  async function createdBody(memoryLimitBytes: number | null): Promise<Record<string, unknown>> {
    let body: Record<string, unknown> = {};
    const client = {
      inspectContainer: () => Promise.reject(new DockerError(404, 'No such container')),
      listVolumes: () => Promise.resolve([]),
      createContainer: (_name: string, created: Record<string, unknown>) => {
        body = created;
        return Promise.resolve();
      },
    } as unknown as DockerClient;
    await new DockerRuntime(client, { coreId: 'core-a' }).ensure('one', spec(memoryLimitBytes));
    return body.HostConfig as Record<string, unknown>;
  }

  it('MemorySwap equals Memory when a limit is set, so swap adds nothing', async () => {
    const gib = 1024 ** 3;
    expect(await createdBody(6 * gib)).toMatchObject({ Memory: 6 * gib, MemorySwap: 6 * gib });
  });

  it('no limit leaves both at 0 (unlimited)', async () => {
    expect(await createdBody(null)).toMatchObject({ Memory: 0, MemorySwap: 0 });
  });
});

describe('DockerRuntime.inspect', () => {
  const coreLabel = 'io.github.vinh466.gamewarden.core';
  const instanceLabel = 'io.github.vinh466.gamewarden.instance';

  function inspectFor(instanceId: string, coreId: string): Record<string, unknown> {
    return {
      Id: `c-${instanceId}`,
      Config: { Image: 'img', Labels: { [coreLabel]: coreId, [instanceLabel]: instanceId }, Env: ['FAKE_WORLD=••••'] },
    };
  }

  function runtimeWith(
    responds: (containerName: string) => Promise<Record<string, unknown>> | Record<string, unknown>,
  ): { runtime: DockerRuntime; seen: string[] } {
    const seen: string[] = [];
    const client = {
      inspectContainerFull: async (containerName: string) => {
        seen.push(containerName);
        return await responds(containerName);
      },
    } as unknown as DockerClient;
    return { runtime: new DockerRuntime(client, { coreId: 'core-a' }), seen };
  }

  it('returns the inspect only when both core and instance labels match', async () => {
    const containers: Record<string, Record<string, unknown>> = {
      'gw-core-a-own': inspectFor('own', 'core-a'),
      'gw-core-a-other-instance': inspectFor('someone-else', 'core-a'),
      'gw-core-a-other-core': inspectFor('other-core', 'core-b'),
      'gw-core-a-no-labels': { Id: 'c', Config: { Image: 'img', Labels: {} } },
    };
    const { runtime, seen } = runtimeWith((name) => {
      if (name === 'gw-core-a-missing') throw new DockerError(404, 'No such container');
      if (name === 'gw-core-a-broken') throw new DockerError(500, 'docker broke');
      return containers[name] ?? { Id: 'nope', Config: { Image: 'img', Labels: {} } };
    });

    await expect(runtime.inspect('own')).resolves.toMatchObject({ Id: 'c-own' });
    await expect(runtime.inspect('other-instance')).resolves.toBeNull();
    await expect(runtime.inspect('other-core')).resolves.toBeNull();
    await expect(runtime.inspect('no-labels')).resolves.toBeNull();
    await expect(runtime.inspect('missing')).resolves.toBeNull();
    await expect(runtime.inspect('broken')).rejects.toThrow('docker broke');
    expect(seen).toContain('gw-core-a-own');
    expect(seen).toContain('gw-core-a-other-core');
  });
});
