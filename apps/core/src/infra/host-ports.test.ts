import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';

import { createHostPortProbe } from './host-ports.ts';

const probe = createHostPortProbe();

function holdUdp(): Promise<{ port: number; close(): void }> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    socket.bind(0, '127.0.0.1', () => resolve({ port: socket.address().port, close: () => socket.close() }));
  });
}

function holdTcp(): Promise<{ port: number; close(): void }> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, close: () => server.close() });
    });
  });
}

describe('HostPortProbe', () => {
  it('UDP: a bound port is not free, a released one is', async () => {
    const held = await holdUdp();
    expect(await probe.isFree(held.port, 'udp', '127.0.0.1')).toBe(false);
    held.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await probe.isFree(held.port, 'udp', '127.0.0.1')).toBe(true);
  });

  it('TCP: a listening port is not free, a released one is', async () => {
    const held = await holdTcp();
    expect(await probe.isFree(held.port, 'tcp', '127.0.0.1')).toBe(false);
    held.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await probe.isFree(held.port, 'tcp', '127.0.0.1')).toBe(true);
  });

  it('an address that is not the host’s is not free', async () => {
    expect(await probe.isFree(40123, 'udp', '203.0.113.9')).toBe(false);
  });
});
