// DockerRuntime: implements app's NodeRuntime port with Core-id labels and names on the Docker Engine API.
import type { ExecResult, LogLine, NodeRuntime, OwnedResource, RuntimeInstance } from '../../app/ports.ts';
import { specHash } from '../../domain/spec-hash.ts';
import type { ContainerInfo, ContainerSpec, ContainerStatus, Health } from '../../domain/types.ts';
import { isNotFound } from './client.ts';
import { CORE_LABEL, INSTANCE_LABEL, listOwnedResources } from './owned.ts';
import type { ContainerCreateBody, ContainerInspect, DockerClient, LogsOptions, PortBindings } from './types.ts';

const PREFIX = 'io.github.vinh466.gamewarden';
const MANAGED_LABEL = `${PREFIX}.managed`;
const SPEC_HASH_LABEL = `${PREFIX}.spec-hash`;

const STATUSES: readonly string[] = ['created', 'running', 'paused', 'restarting', 'removing', 'exited', 'dead'];

function parseStatus(value: string): ContainerStatus {
  if (!STATUSES.includes(value)) throw new Error(`unexpected Docker container status: ${value}`);
  return value as ContainerStatus;
}

function parseHealth(value: string | undefined): Health {
  if (value === undefined || value === '' || value === 'none') return 'none';
  if (value === 'starting' || value === 'healthy' || value === 'unhealthy') return value;
  throw new Error(`unexpected Docker health status: ${value}`);
}

/** Docker zero dates are `0001-01-01T00:00:00Z` (also with a fraction); they mean null. */
function parseDockerDate(value: string | undefined): Date | null {
  if (value === undefined || value === '' || value.startsWith('0001-01-01')) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`invalid Docker timestamp: ${value}`);
  return date;
}

function stripSlash(name: string): string {
  return name.startsWith('/') ? name.slice(1) : name;
}

const RFC3339_Z = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

/**
 * Docker's `logs?since` wants `<unix seconds>[.<nanos>]`, not RFC 3339 (which it rejects with 400). Convert a Docker
 * log timestamp text exactly, keeping its nanoseconds as a string (no float rounding).
 */
export function toDockerSince(timestamp: string): string {
  const match = RFC3339_Z.exec(timestamp);
  if (!match) throw new Error(`invalid RFC 3339 log timestamp: ${timestamp}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const nanos = (match[7] ?? '').padEnd(9, '0').slice(0, 9);
  const seconds = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  if (!Number.isFinite(seconds)) throw new Error(`invalid RFC 3339 log timestamp: ${timestamp}`);
  return `${seconds}.${nanos}`;
}

export type UsedHostPort = { port: number; protocol: 'tcp' | 'udp'; holder: string };

/**
 * Map Docker `HostConfig.PortBindings` to used host ports. Docker declares bindings for created and stopped
 * containers too, unlike the summary `Ports` list. Empty `HostPort` means an ephemeral port is chosen at start.
 */
export function portsFromBindings(bindings: PortBindings | undefined, holder: string): UsedHostPort[] {
  const ports: UsedHostPort[] = [];
  if (!bindings) return ports;
  for (const [key, entries] of Object.entries(bindings)) {
    const slash = key.lastIndexOf('/');
    if (slash < 0) continue;
    const protocol = key.slice(slash + 1);
    if (protocol !== 'tcp' && protocol !== 'udp') continue;
    for (const entry of entries ?? []) {
      if (!entry) continue;
      if (entry.HostPort === undefined || entry.HostPort === null || entry.HostPort.trim() === '') continue;
      const port = Number(entry.HostPort);
      if (!Number.isSafeInteger(port) || port <= 0) continue;
      ports.push({ port, protocol, holder });
    }
  }
  return ports;
}

export class DockerRuntime implements NodeRuntime {
  private readonly client: DockerClient;
  private readonly coreId: string;

  constructor(client: DockerClient, opts: { coreId: string }) {
    this.client = client;
    this.coreId = opts.coreId;
  }

  async list(): Promise<RuntimeInstance[]> {
    const summaries = await this.client.listContainers({
      all: true,
      labels: { [CORE_LABEL]: this.coreId },
    });
    const instances: RuntimeInstance[] = [];
    for (const summary of summaries) {
      let inspect: ContainerInspect;
      try {
        inspect = await this.client.inspectContainer(summary.Id);
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      instances.push({
        instanceId: summary.Labels[INSTANCE_LABEL] ?? '',
        containerId: summary.Id,
        image: inspect.Config.Image,
        info: this.toInfo(inspect),
      });
    }
    return instances;
  }

  async inspect(instanceId: string): Promise<Record<string, unknown> | null> {
    const name = this.containerName(instanceId);
    let inspect: Record<string, unknown>;
    try {
      inspect = await this.client.inspectContainerFull(name);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    const config = inspect.Config;
    if (config === null || typeof config !== 'object' || Array.isArray(config)) return null;
    const labels = (config as Record<string, unknown>).Labels;
    if (labels === null || typeof labels !== 'object' || Array.isArray(labels)) return null;
    const owned = labels as Record<string, unknown>;
    if (owned[CORE_LABEL] !== this.coreId || owned[INSTANCE_LABEL] !== instanceId) return null;
    return inspect;
  }

  async ensure(instanceId: string, spec: ContainerSpec): Promise<{ recreated: boolean }> {
    const name = this.containerName(instanceId);
    const hash = specHash(spec);
    const existing = await this.inspectOptional(name);
    if (existing) this.assertOwned(name, existing);
    await this.ensureVolumes(instanceId, spec);
    if (existing) {
      if (existing.Config.Labels[SPEC_HASH_LABEL] === hash) return { recreated: false };
      await this.client.removeContainer(existing.Id, { force: true });
    }
    await this.client.createContainer(name, this.createBody(instanceId, spec, hash));
    return { recreated: true };
  }

  async start(instanceId: string): Promise<void> {
    const inspect = await this.inspectOwned(instanceId);
    await this.client.startContainer(inspect.Id);
  }

  async stop(instanceId: string, timeoutSec: number): Promise<{ exitCode: number | null; finishedAt: Date | null }> {
    const inspect = await this.inspectOwned(instanceId);
    await this.client.stopContainer(inspect.Id, timeoutSec);
    await this.client.waitContainer(inspect.Id);
    const after = await this.client.inspectContainer(inspect.Id);
    const info = this.toInfo(after);
    return { exitCode: info.exitCode, finishedAt: info.finishedAt };
  }

  async kill(instanceId: string): Promise<void> {
    const inspect = await this.inspectOwned(instanceId);
    if (!inspect.State.Running) return;
    await this.client.killContainer(inspect.Id);
  }

  async remove(instanceId: string, opts: { volumes: boolean; volumeNames: string[] }): Promise<void> {
    const name = this.containerName(instanceId);
    const existing = await this.inspectOptional(name);
    if (existing) {
      this.assertOwned(name, existing);
      await this.client.removeContainer(existing.Id, { force: true });
    }
    if (!opts.volumes || opts.volumeNames.length === 0) return;
    const all = await this.client.listVolumes({});
    const byName = new Map(all.map((volume) => [volume.name, volume]));
    const foreign = new Set<string>();
    for (const volume of opts.volumeNames) {
      const fullName = this.volumeName(instanceId, volume);
      const found = byName.get(fullName);
      if (!found) continue;
      if (!this.isOwnedVolume(found, instanceId)) {
        foreign.add(fullName);
        continue;
      }
      try {
        await this.client.removeVolume(fullName);
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    }
    if (foreign.size > 0) {
      throw new Error(
        `refusing: volume ${[...foreign].join(', ')} is not labelled for core ${this.coreId} instance ${instanceId}`,
      );
    }
  }

  async pull(image: string, onProgress: (pct: number) => void, signal: AbortSignal): Promise<void> {
    await this.client.pullImage(image, onProgress, signal);
  }

  async imageLabels(image: string): Promise<Record<string, string> | null> {
    const inspected = await this.client.inspectImage(image);
    return inspected ? inspected.labels : null;
  }

  async *logs(
    instanceId: string,
    opts: { since?: string; tail?: number; follow: boolean; signal: AbortSignal },
  ): AsyncGenerator<LogLine> {
    const inspect = await this.inspectOwned(instanceId);
    const logsOpts: LogsOptions = {
      follow: opts.follow,
      signal: opts.signal,
      ...(opts.since !== undefined ? { since: toDockerSince(opts.since) } : {}),
      ...(opts.tail !== undefined ? { tail: opts.tail } : {}),
    };
    yield* this.client.logs(inspect.Id, logsOpts);
  }

  async stdin(instanceId: string): Promise<{ write(line: string): Promise<void>; close(): void }> {
    const inspect = await this.inspectOwned(instanceId);
    return this.client.attachStdin(inspect.Id);
  }

  async exec(
    instanceId: string,
    argv: string[],
    opts: { timeoutSec: number; signal?: AbortSignal },
  ): Promise<ExecResult> {
    const inspect = await this.inspectOwned(instanceId);
    return this.client.exec(inspect.Id, argv, opts);
  }

  async *events(signal: AbortSignal): AsyncGenerator<{ instanceId: string; action: string }> {
    const events = this.client.events({ labels: { [CORE_LABEL]: this.coreId }, signal });
    for await (const event of events) {
      const instanceId = event.labels[INSTANCE_LABEL];
      if (instanceId === undefined) continue;
      yield { instanceId, action: event.action };
    }
  }

  ownedResources(): Promise<OwnedResource[]> {
    return listOwnedResources(this.client, this.coreId);
  }

  async usedHostPorts(): Promise<UsedHostPort[]> {
    const summaries = await this.client.listContainers({ all: true, labels: {} });
    const ports: UsedHostPort[] = [];
    for (const summary of summaries) {
      const name = stripSlash(summary.Names[0] ?? summary.Id);
      const instanceId = summary.Labels[INSTANCE_LABEL];
      const holder = summary.Labels[CORE_LABEL] === this.coreId && instanceId !== undefined ? instanceId : name;
      let inspect: ContainerInspect;
      try {
        inspect = await this.client.inspectContainer(summary.Id);
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      ports.push(...portsFromBindings(inspect.HostConfig.PortBindings, holder));
    }
    return ports;
  }

  // --- internals ---

  private containerName(instanceId: string): string {
    return `gw-${this.coreId}-${instanceId}`;
  }

  private volumeName(instanceId: string, volume: string): string {
    return `gw-${this.coreId}-${instanceId}-${volume}`;
  }

  private isOwnedVolume(volume: { labels: Record<string, string> }, instanceId: string): boolean {
    return volume.labels[CORE_LABEL] === this.coreId && volume.labels[INSTANCE_LABEL] === instanceId;
  }

  private async ensureVolumes(instanceId: string, spec: ContainerSpec): Promise<void> {
    if (spec.volumes.length === 0) return;
    const filter = { [CORE_LABEL]: this.coreId, [INSTANCE_LABEL]: instanceId };
    const before = await this.client.listVolumes(filter);
    const ownedNames = new Set(
      before.filter((volume) => this.isOwnedVolume(volume, instanceId)).map((volume) => volume.name),
    );
    const labels = this.volumeLabels(instanceId, spec);
    for (const volume of spec.volumes) {
      const name = this.volumeName(instanceId, volume.name);
      if (!ownedNames.has(name)) await this.client.createVolume(name, labels);
    }
    const after = await this.client.listVolumes(filter);
    const afterOwned = new Set(
      after.filter((volume) => this.isOwnedVolume(volume, instanceId)).map((volume) => volume.name),
    );
    for (const volume of spec.volumes) {
      const name = this.volumeName(instanceId, volume.name);
      if (!afterOwned.has(name)) {
        throw new Error(`refusing: volume ${name} is not labelled for core ${this.coreId} instance ${instanceId}`);
      }
    }
  }

  private volumeLabels(instanceId: string, spec: ContainerSpec): Record<string, string> {
    return {
      ...spec.labels,
      [CORE_LABEL]: this.coreId,
      [INSTANCE_LABEL]: instanceId,
      [MANAGED_LABEL]: 'true',
    };
  }

  private containerLabels(instanceId: string, spec: ContainerSpec, hash: string): Record<string, string> {
    return {
      ...spec.labels,
      [CORE_LABEL]: this.coreId,
      [INSTANCE_LABEL]: instanceId,
      [MANAGED_LABEL]: 'true',
      [SPEC_HASH_LABEL]: hash,
    };
  }

  private createBody(instanceId: string, spec: ContainerSpec, hash: string): ContainerCreateBody {
    const portBindings: Record<string, Array<{ HostIp: string; HostPort: string }>> = {};
    for (const port of spec.ports) {
      const key = `${port.container}/${port.protocol}`;
      const bindings = portBindings[key] ?? [];
      bindings.push({ HostIp: port.bindAddress, HostPort: String(port.host) });
      portBindings[key] = bindings;
    }
    return {
      Image: spec.image,
      Env: Object.entries(spec.env).map(([key, value]) => `${key}=${value}`),
      Labels: this.containerLabels(instanceId, spec, hash),
      OpenStdin: true,
      StdinOnce: false,
      Tty: false,
      StopTimeout: spec.stopTimeoutSec,
      HostConfig: {
        PortBindings: portBindings,
        Mounts: spec.volumes.map((volume) => ({
          Type: 'volume',
          Source: this.volumeName(instanceId, volume.name),
          Target: volume.mountPath,
        })),
        Memory: spec.memoryLimitBytes ?? 0,
        // Without it Docker adds as much swap again as the limit.
        MemorySwap: spec.memoryLimitBytes ?? 0,
        RestartPolicy: { Name: 'no' },
        LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } },
      },
    };
  }

  private toInfo(inspect: ContainerInspect): ContainerInfo {
    const status = parseStatus(inspect.State.Status);
    return {
      status,
      health: parseHealth(inspect.State.Health?.Status),
      startedAt: parseDockerDate(inspect.State.StartedAt),
      finishedAt: parseDockerDate(inspect.State.FinishedAt),
      exitCode: status === 'exited' || status === 'dead' ? inspect.State.ExitCode : null,
      specHash: inspect.Config.Labels[SPEC_HASH_LABEL] ?? '',
    };
  }

  private async inspectOptional(name: string): Promise<ContainerInspect | null> {
    try {
      return await this.client.inspectContainer(name);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  private async inspectOwned(instanceId: string): Promise<ContainerInspect> {
    const name = this.containerName(instanceId);
    const inspect = await this.inspectOptional(name);
    if (!inspect) throw new Error(`container not found: ${name}`);
    this.assertOwned(name, inspect);
    return inspect;
  }

  private assertOwned(name: string, inspect: ContainerInspect): void {
    if (inspect.Config.Labels[CORE_LABEL] !== this.coreId) {
      const owner = inspect.Config.Labels[CORE_LABEL] ?? 'unknown';
      throw new Error(`refusing to touch container ${name}: owned by core ${owner}, not ${this.coreId}`);
    }
  }
}
