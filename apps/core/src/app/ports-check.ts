import type { AdapterManifest } from '@gamewarden/contracts';

import { AppError } from './errors.ts';
import type { HostPortProbe, InstancePort, InstanceStore, NodeRuntime } from './ports.ts';

export interface PortCheckDeps {
  runtime: NodeRuntime;
  instances: InstanceStore;
  probe: HostPortProbe;
  gameBind: string;
}

const SUGGEST_RANGE = 100;
const OTHER_PROGRAM = 'another program on the host';

type PublishedPort = AdapterManifest['ports'][number];

export function publishedPorts(adapter: AdapterManifest): PublishedPort[] {
  return adapter.ports.filter((port) => port.publish);
}

/** Resolves the host port of every published adapter port: the request, else the adapter's default. */
export function toInstancePorts(adapter: AdapterManifest, requested: Record<string, number> = {}): InstancePort[] {
  return publishedPorts(adapter).map((port) => ({
    name: port.name,
    host: requested[port.name] ?? port.default,
    container: port.container,
    protocol: port.protocol,
  }));
}

/** Who holds a host port, or null when it is free (lifecycle §5, Port conflicts). */
async function findHolder(
  deps: PortCheckDeps,
  port: number,
  protocol: 'tcp' | 'udp',
  ignoreInstanceId: string | undefined,
  known: {
    used: Awaited<ReturnType<NodeRuntime['usedHostPorts']>>;
    others: Array<{ name: string; ports: InstancePort[] }>;
  },
): Promise<string | null> {
  const used = known.used.find(
    (entry) => entry.port === port && entry.protocol === protocol && entry.holder !== ignoreInstanceId,
  );
  if (used) return used.holder;
  const other = known.others.find((instance) =>
    instance.ports.some((entry) => entry.host === port && entry.protocol === protocol),
  );
  if (other) return other.name;
  return (await deps.probe.isFree(port, protocol, deps.gameBind)) ? null : OTHER_PROGRAM;
}

async function loadKnown(deps: PortCheckDeps, ignoreInstanceId: string | undefined) {
  const [used, instances] = await Promise.all([deps.runtime.usedHostPorts(), deps.instances.list()]);
  const others = instances
    .filter((instance) => instance.id !== ignoreInstanceId)
    .map((instance) => ({ name: instance.name, ports: instance.ports }));
  return { used, others };
}

/**
 * Throws `409 port-conflict` naming the holder. With `previous` (an update), a port the instance already has is not
 * checked again: its own container holds it.
 */
export async function assertPortsFree(
  deps: PortCheckDeps,
  ports: InstancePort[],
  opts: { instanceId?: string; previous?: InstancePort[] } = {},
): Promise<void> {
  const known = await loadKnown(deps, opts.instanceId);
  const seen = new Map<string, string>();
  for (const port of ports) {
    const key = `${port.host}/${port.protocol}`;
    const duplicate = seen.get(key);
    if (duplicate !== undefined) throw conflict(port, `this instance (port "${duplicate}")`);
    seen.set(key, port.name);
    const unchanged = opts.previous?.some((old) => old.host === port.host && old.protocol === port.protocol);
    if (unchanged) continue;
    const holder = await findHolder(deps, port.host, port.protocol, opts.instanceId, known);
    if (holder !== null) throw conflict(port, holder);
  }
}

function conflict(port: InstancePort, holder: string): AppError {
  return new AppError('port-conflict', `Port ${port.host}/${port.protocol} is used by ${holder}`, {
    port: port.host,
    protocol: port.protocol,
    holder,
  });
}

/** Each published port's default, or the next free one up to +100 (none free: the default, so the check names it). */
export async function suggestPorts(deps: PortCheckDeps, adapter: AdapterManifest): Promise<Record<string, number>> {
  const known = await loadKnown(deps, undefined);
  const taken = new Set<string>();
  const result: Record<string, number> = {};
  for (const port of publishedPorts(adapter)) {
    let chosen = port.default;
    for (let offset = 0; offset <= SUGGEST_RANGE; offset += 1) {
      const candidate = port.default + offset;
      if (candidate > 65535) break;
      const key = `${candidate}/${port.protocol}`;
      if (taken.has(key)) continue;
      if ((await findHolder(deps, candidate, port.protocol, undefined, known)) === null) {
        chosen = candidate;
        break;
      }
    }
    taken.add(`${chosen}/${port.protocol}`);
    result[port.name] = chosen;
  }
  return result;
}
