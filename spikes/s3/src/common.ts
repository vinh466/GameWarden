// Shared by the spike scripts: names, labels and the fake-game container spec.
import { call, qs, DockerError } from './engine.ts';

export const IMAGE = process.env.S3_IMAGE ?? 'gw-s3/fake-game:dev';
export const LABEL_KEY = 'io.gamewarden.spike';
export const LABELS = { [LABEL_KEY]: 's3' };
export const LABEL_FILTER = { label: [`${LABEL_KEY}=s3`] };

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const t0 = Date.now();
export function say(msg: string): void {
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}

/** Every name this spike creates starts with gw-s3-; refuse anything else so a typo cannot touch another stack. */
export function own(name: string): string {
  if (!name.startsWith('gw-s3-')) throw new Error(`refusing to touch ${name}`);
  return name;
}

export type Spec = {
  name: string;
  volume?: string;
  env?: Record<string, string>;
  restart?: 'no' | 'unless-stopped';
  memory?: number;
  cmd?: string[];
  entrypoint?: string[];
};

export function containerBody(s: Spec) {
  return {
    Image: IMAGE,
    Labels: { ...LABELS, 'io.gamewarden.instance': s.name },
    Env: Object.entries({ FAKE_READY_DELAY: '1', FAKE_TICK: '2', ...s.env }).map(([k, v]) => `${k}=${v}`),
    ...(s.cmd ? { Cmd: s.cmd } : {}),
    ...(s.entrypoint ? { Entrypoint: s.entrypoint } : {}),
    OpenStdin: true,
    StdinOnce: false,
    Tty: false,
    AttachStdin: false,
    StopTimeout: 10,
    ExposedPorts: { '2456/udp': {} },
    HostConfig: {
      ...(s.volume ? { Mounts: [{ Type: 'volume' as const, Source: own(s.volume), Target: '/data' }] } : {}),
      RestartPolicy: { Name: s.restart ?? ('no' as const) },
      Memory: s.memory ?? 256 * 1024 * 1024,
      NanoCpus: 500_000_000,
      PortBindings: { '2456/udp': [{ HostIp: '127.0.0.1', HostPort: '' }] },
      LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } },
    },
  };
}

export async function createContainer(s: Spec): Promise<string> {
  const r = await call<{ Id: string; Warnings: string[] }>(
    'POST',
    `/containers/create${qs({ name: own(s.name) })}`,
    containerBody(s),
  );
  return r.Id;
}

export async function createVolume(name: string): Promise<void> {
  await call('POST', '/volumes/create', { Name: own(name), Labels: LABELS });
}

/** Removes our container (force, with anonymous volumes) if it exists. */
export async function removeIfExists(name: string): Promise<void> {
  try {
    await call('DELETE', `/containers/${own(name)}${qs({ force: true, v: true })}`);
  } catch (e) {
    if (!(e instanceof DockerError && e.status === 404)) throw e;
  }
}

export async function removeVolumeIfExists(name: string): Promise<void> {
  try {
    await call('DELETE', `/volumes/${own(name)}`);
  } catch (e) {
    if (!(e instanceof DockerError && e.status === 404)) throw e;
  }
}

export type Inspect = {
  Id: string;
  Name: string;
  RestartCount: number;
  State: {
    Status: string;
    Running: boolean;
    ExitCode: number;
    OOMKilled: boolean;
    StartedAt: string;
    FinishedAt: string;
    Health?: { Status: string; FailingStreak: number; Log: { ExitCode: number; Start: string }[] };
  };
  Config: { StopTimeout?: number; OpenStdin: boolean; StdinOnce: boolean; Tty: boolean; Labels: Record<string, string> };
  HostConfig: Record<string, unknown>;
  Mounts: { Type: string; Name?: string; Destination: string }[];
  NetworkSettings: { Ports: Record<string, { HostIp: string; HostPort: string }[] | null> };
};

export const inspect = (id: string) => call<Inspect>('GET', `/containers/${id}/json`);

export async function waitFor<T>(what: string, fn: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}
