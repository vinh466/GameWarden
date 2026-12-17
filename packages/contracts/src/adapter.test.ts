import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { AdapterManifest } from './adapter.ts';

interface RawManifest {
  schemaVersion: number;
  id: string;
  name: string;
  supportLevel: string;
  image: { repository: string; version?: string; digest?: string };
  env?: Record<string, string>;
  ports: { name: string; container: number; protocol: string; default: number; publish: boolean }[];
  volumes: { name: string; mountPath: string; purpose: string }[];
  settings: {
    key: string;
    type: string;
    env: string;
    default?: unknown;
    label: { en: string; vi: string };
  }[];
  secrets: { key: string; env: string; generate?: { length: number } }[];
  stop: { timeoutSeconds: number };
  readiness: { timeoutSeconds: number };
  console: { stdin: boolean };
}

function validManifest(): RawManifest {
  return {
    schemaVersion: 2,
    id: 'test-game',
    name: 'Test game',
    supportLevel: 'L1',
    image: { repository: 'example/test-game', version: '1.0.0' },
    ports: [{ name: 'game', container: 8211, protocol: 'udp', default: 8211, publish: true }],
    volumes: [{ name: 'data', mountPath: '/data', purpose: 'data' }],
    settings: [
      {
        key: 'world',
        type: 'string',
        env: 'WORLD_NAME',
        default: 'world',
        label: { en: 'World', vi: 'Thế giới' },
      },
    ],
    secrets: [],
    stop: { timeoutSeconds: 10 },
    readiness: { timeoutSeconds: 60 },
    console: { stdin: false },
  };
}

function pathsOf(input: unknown): string[] {
  const result = AdapterManifest.safeParse(input);
  if (result.success) {
    return [];
  }
  return result.error.issues.map((issue) => issue.path.map(String).join('.'));
}

function readAdapter(id: string): unknown {
  const url = new URL(`../../../adapters/${id}/adapter.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as unknown;
}

describe('AdapterManifest', () => {
  it('accepts the built-in Palworld adapter', () => {
    const result = AdapterManifest.safeParse(readAdapter('palworld'));

    expect(result.success).toBe(true);
  });

  it('accepts the built-in fake-game adapter', () => {
    const result = AdapterManifest.safeParse(readAdapter('fake-game'));

    expect(result.success).toBe(true);
  });

  it('rejects a port with protocol sctp at ports.0.protocol', () => {
    const manifest = validManifest();
    manifest.ports[0]!.protocol = 'sctp';

    expect(pathsOf(manifest)).toContain('ports.0.protocol');
  });

  it('rejects a duplicate env name', () => {
    const manifest = validManifest();
    manifest.env = { WORLD_NAME: 'constant' };

    expect(pathsOf(manifest)).toContain('settings.0.env');
  });

  it('rejects an image with both version and digest', () => {
    const manifest = validManifest();
    manifest.image.digest = `sha256:${'a'.repeat(64)}`;

    expect(pathsOf(manifest).some((path) => path.startsWith('image'))).toBe(true);
  });

  it('rejects a manifest with no data volume', () => {
    const manifest = validManifest();
    manifest.volumes[0]!.purpose = 'server';

    expect(pathsOf(manifest)).toContain('volumes');
  });
});
