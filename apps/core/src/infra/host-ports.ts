import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';

import type { HostPortProbe } from '../app/ports.ts';

function probeUdp(port: number, address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createSocket(address.includes(':') ? 'udp6' : 'udp4');
    socket.once('error', () => {
      try {
        socket.close();
      } catch {
        // never bound: nothing to close
      }
      resolve(false);
    });
    socket.bind(port, address, () => {
      socket.close(() => resolve(true));
    });
  });
}

function probeTcp(port: number, address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: address, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** Tries to bind the port on the game bind address (Core runs with host networking, configuration.md). */
export function createHostPortProbe(): HostPortProbe {
  return {
    isFree: (port, protocol, address) => (protocol === 'udp' ? probeUdp(port, address) : probeTcp(port, address)),
  };
}
