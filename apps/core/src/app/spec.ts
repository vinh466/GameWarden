import type { AdapterManifest } from '@gamewarden/contracts';

import type { ContainerSpec } from '../domain/types.ts';
import type { InstancePort, InstanceRecord } from './ports.ts';
import type { SettingValue } from './settings.ts';

export interface SpecConfig {
  gameBind: string;
  /** `GW_DEFAULT_MEMORY_LIMIT`; empty means none. */
  defaultMemoryLimit: string;
}

const MEMORY_PATTERN = /^(\d+)([mg])$/i;

/** `512m` or `6g` to bytes; null for empty or unparsable text. */
export function parseMemoryLimit(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const match = MEMORY_PATTERN.exec(text.trim());
  if (!match) return null;
  const unit = (match[2] ?? 'm').toLowerCase() === 'g' ? 1024 ** 3 : 1024 ** 2;
  return Number(match[1]) * unit;
}

/** `repository:version` or `repository@digest`. */
export function imageRefOf(adapter: AdapterManifest): string {
  return 'digest' in adapter.image
    ? `${adapter.image.repository}@${adapter.image.digest}`
    : `${adapter.image.repository}:${adapter.image.version}`;
}

/** Pinned means a digest or a version tag other than `latest` and `edge`; those may be pulled again. */
export function isPinnedImage(ref: string): boolean {
  if (ref.includes('@')) return true;
  const lastSlash = ref.lastIndexOf('/');
  const colon = ref.lastIndexOf(':');
  if (colon <= lastSlash) return false;
  const tag = ref.slice(colon + 1);
  return tag !== 'latest' && tag !== 'edge';
}

function envText(value: SettingValue): string {
  if (typeof value === 'boolean') return value ? '1' : '0';
  return String(value);
}

/** Environment: adapter constants, then each setting, then each secret (adapter order). */
function buildEnv(
  instance: InstanceRecord,
  adapter: AdapterManifest,
  secrets: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = { ...adapter.env };
  for (const setting of adapter.settings) {
    const value = (instance.settings[setting.key] ?? setting.default) as SettingValue | undefined;
    if (value !== undefined) env[setting.env] = envText(value);
  }
  for (const secret of adapter.secrets) {
    const value = secrets[secret.key];
    if (value !== undefined) env[secret.env] = value;
  }
  return env;
}

function buildPorts(ports: InstancePort[], gameBind: string): ContainerSpec['ports'] {
  return ports.map((port) => ({
    host: port.host,
    container: port.container,
    protocol: port.protocol,
    bindAddress: gameBind,
  }));
}

export function buildSpec(
  instance: InstanceRecord,
  adapter: AdapterManifest,
  secrets: Record<string, string>,
  config: SpecConfig,
  /** `image`: the container's image when it is not `instance.imageRef` yet (image update, lifecycle §7). */
  overrides: { image?: string } = {},
): ContainerSpec {
  const memory = instance.memoryLimit ?? adapter.resources?.memoryLimit ?? (config.defaultMemoryLimit || null);
  return {
    image: overrides.image ?? instance.imageRef,
    env: buildEnv(instance, adapter, secrets),
    ports: buildPorts(instance.ports, config.gameBind),
    volumes: adapter.volumes.map((volume) => ({ name: volume.name, mountPath: volume.mountPath })),
    memoryLimitBytes: parseMemoryLimit(memory),
    stopTimeoutSec: adapter.stop.timeoutSeconds,
    labels: {},
  };
}
