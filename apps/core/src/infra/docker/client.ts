// A thin Docker Engine API client on node:http over the unix socket (S3 note: no dockerode).
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { redact } from '../../shared/redact.ts';
import type { z } from 'zod';
import { assembleLines, createPullProgress, demuxFrames, ndjsonLines, parseEventLine } from './streams.ts';
import type {
  ContainerSummary,
  DockerClient,
  DockerClientOptions,
  DockerInfo,
  ExecResult,
  LogStream,
} from './types.ts';
import { createSchema, execInspectSchema, infoSchema, inspectSchema, versionSchema, waitSchema } from './types.ts';

const EXEC_OUTPUT_CAP = 64 * 1024;

export class DockerError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DockerError';
    this.status = status;
  }
}

export function isNotFound(error: unknown): boolean {
  return error instanceof DockerError && error.status === 404;
}

type Query = Record<string, string | number | boolean | object | undefined>;

function queryString(query: Query): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const text =
      typeof value === 'object'
        ? JSON.stringify(value)
        : typeof value === 'boolean'
          ? value
            ? '1'
            : '0'
          : String(value);
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(text)}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

const labelFilter = (labels: Record<string, string>): string[] => Object.entries(labels).map(([k, v]) => `${k}=${v}`);

async function readAll(res: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Docker's message from a JSON error body, passed through redact(): Engine errors can quote container env. */
function toDockerError(status: number, body: Buffer): DockerError {
  const text = body.toString('utf8');
  let message = text;
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed.message === 'string') message = parsed.message;
  } catch {
    // not JSON: keep the raw text
  }
  return new DockerError(status, redact(message.trim()));
}

function splitImageRef(ref: string): { fromImage: string; tag?: string } {
  if (ref.includes('@')) return { fromImage: ref };
  const colon = ref.lastIndexOf(':');
  if (colon > ref.lastIndexOf('/')) return { fromImage: ref.slice(0, colon), tag: ref.slice(colon + 1) };
  return { fromImage: ref, tag: 'latest' };
}

const KEPT_INSPECT_LABELS = new Set([
  'io.github.vinh466.gamewarden.core',
  'io.github.vinh466.gamewarden.instance',
  'io.github.vinh466.gamewarden.managed',
]);

/** `Config.Env` values and non-Core label values never leave infra; keys stay visible. */
function maskInspectSecrets(inspect: Record<string, unknown>): Record<string, unknown> {
  const configValue = inspect.Config;
  if (configValue === null || typeof configValue !== 'object' || Array.isArray(configValue)) return inspect;
  const config = configValue as Record<string, unknown>;
  const next: Record<string, unknown> = { ...config };

  const envValue = config.Env;
  if (Array.isArray(envValue)) {
    next.Env = envValue.map((entry) => {
      if (typeof entry !== 'string') return '••••';
      const equals = entry.indexOf('=');
      return equals < 0 ? `${entry}=••••` : `${entry.slice(0, equals)}=••••`;
    });
  }

  const labelsValue = config.Labels;
  if (labelsValue !== null && typeof labelsValue === 'object' && !Array.isArray(labelsValue)) {
    const labels: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(labelsValue as Record<string, unknown>)) {
      labels[key] = KEPT_INSPECT_LABELS.has(key) && typeof value === 'string' ? value : '••••';
    }
    next.Labels = labels;
  }

  return { ...inspect, Config: next };
}

export function createDockerClient(options: DockerClientOptions): DockerClient {
  const { socketPath, apiVersion = '1.47' } = options;

  function open(
    method: string,
    path: string,
    init: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal | undefined } = {},
  ): { req: http.ClientRequest; response: Promise<http.IncomingMessage> } {
    const data = init.body === undefined ? undefined : Buffer.from(JSON.stringify(init.body));
    const req = http.request({
      socketPath,
      method,
      path: `/v${apiVersion}${path}`,
      headers: {
        Host: 'docker',
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(data.length) } : {}),
        ...init.headers,
      },
      ...(init.signal ? { signal: init.signal } : {}),
    });
    const response = new Promise<http.IncomingMessage>((resolve, reject) => {
      req.on('response', resolve);
      req.on('error', reject);
    });
    req.end(data);
    return { req, response };
  }

  /** One request, whole body; non-2xx throws DockerError, except the statuses in `okStatuses`. */
  async function request(
    method: string,
    path: string,
    init: { body?: unknown; okStatuses?: number[]; signal?: AbortSignal | undefined } = {},
  ): Promise<{ status: number; body: Buffer; json: unknown }> {
    const res = await open(method, path, init).response;
    const body = await readAll(res);
    const status = res.statusCode ?? 0;
    if ((status < 200 || status >= 300) && !init.okStatuses?.includes(status)) throw toDockerError(status, body);
    const isJson = (res.headers['content-type'] ?? '').includes('json') && body.length > 0;
    return { status, body, json: isJson ? (JSON.parse(body.toString('utf8')) as unknown) : undefined };
  }

  async function getJson<T>(path: string): Promise<T> {
    return (await request('GET', path)).json as T;
  }

  /** Unknown JSON from Docker through a zod schema. */
  const parse = <S extends z.ZodType>(schema: S, json: unknown): z.output<S> => schema.parse(json);

  /** A streaming response (logs, events, pull). Aborting `signal` ends the stream quietly when `quietAbort`. */
  async function* streamBody(
    method: string,
    path: string,
    signal: AbortSignal | undefined,
    quietAbort: boolean,
  ): AsyncGenerator<Buffer> {
    try {
      const res = await open(method, path, { signal }).response;
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) throw toDockerError(status, await readAll(res));
      for await (const chunk of res) yield chunk as Buffer;
    } catch (error) {
      if (quietAbort && signal?.aborted) return;
      throw error;
    }
  }

  const lifecycle = (id: string, action: string, query: Query = {}) =>
    request('POST', `/containers/${id}/${action}${queryString(query)}`, { okStatuses: [304] }).then(() => undefined);

  return {
    async ping() {
      await request('GET', '/_ping');
    },

    version: async () => parse(versionSchema, (await request('GET', '/version')).json),

    async info(): Promise<DockerInfo> {
      const [versionJson, infoJson] = await Promise.all([request('GET', '/version'), request('GET', '/info')]);
      const version = parse(versionSchema, versionJson.json);
      const info = parse(infoSchema, infoJson.json);
      return {
        ServerVersion: info.ServerVersion,
        ApiVersion: version.ApiVersion,
        LiveRestoreEnabled: info.LiveRestoreEnabled,
        DockerRootDir: info.DockerRootDir,
        MemTotal: info.MemTotal,
      };
    },

    async listContainers({ all, labels }) {
      const filters = { label: labelFilter(labels) };
      const rows = await getJson<ContainerSummary[]>(`/containers/json${queryString({ all, filters })}`);
      return rows.map((r) => ({
        Id: r.Id,
        Names: r.Names,
        Image: r.Image,
        State: r.State,
        Labels: r.Labels ?? {},
        Ports: r.Ports ?? [],
      }));
    },

    async inspectContainer(id) {
      const r = parse(inspectSchema, (await request('GET', `/containers/${id}/json`)).json);
      // Config.Env is never copied: it holds secrets.
      return {
        Id: r.Id,
        Name: r.Name,
        Created: r.Created,
        State: {
          Status: r.State.Status,
          Running: r.State.Running,
          ExitCode: r.State.ExitCode,
          StartedAt: r.State.StartedAt,
          FinishedAt: r.State.FinishedAt,
          ...(r.State.Health ? { Health: { Status: r.State.Health.Status } } : {}),
        },
        Config: { Image: r.Config.Image, Labels: r.Config.Labels ?? {} },
        HostConfig: { Memory: r.HostConfig.Memory, PortBindings: r.HostConfig.PortBindings },
      };
    },

    async inspectContainerFull(id) {
      const r = await request('GET', `/containers/${encodeURIComponent(id)}/json`, {
        signal: AbortSignal.timeout(5_000),
      });
      const raw = r.json;
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('unexpected Docker inspect response');
      }
      return maskInspectSecrets(raw as Record<string, unknown>);
    },

    async createContainer(name, body) {
      const r = await request('POST', `/containers/create${queryString({ name })}`, { body });
      return { id: parse(createSchema, r.json).Id };
    },

    startContainer: (id) => lifecycle(id, 'start'),
    stopContainer: (id, timeoutSec) => lifecycle(id, 'stop', { t: timeoutSec }),
    killContainer: (id) => lifecycle(id, 'kill'),

    async removeContainer(id, { force }) {
      await request('DELETE', `/containers/${id}${queryString({ force, v: true })}`);
    },

    async waitContainer(id, signal) {
      const path = `/containers/${id}/wait${queryString({ condition: 'not-running' })}`;
      const r = await request('POST', path, { signal });
      return { exitCode: parse(waitSchema, r.json).StatusCode };
    },

    async createVolume(name, labels) {
      await request('POST', '/volumes/create', { body: { Name: name, Labels: labels } });
    },

    async listVolumes(labels) {
      const filters = { label: labelFilter(labels) };
      const r = await getJson<{ Volumes: { Name: string; Labels: Record<string, string> | null }[] | null }>(
        `/volumes${queryString({ filters })}`,
      );
      return (r.Volumes ?? []).map((v) => ({ name: v.Name, labels: v.Labels ?? {} }));
    },

    async removeVolume(name) {
      await request('DELETE', `/volumes/${encodeURIComponent(name)}`);
    },

    async pullImage(ref, onProgress, signal) {
      const progress = createPullProgress();
      const path = `/images/create${queryString(splitImageRef(ref))}`;
      for await (const line of ndjsonLines(streamBody('POST', path, signal, false))) {
        const parsed = JSON.parse(line) as { error?: string; status?: string; id?: string };
        if (parsed.error !== undefined) throw new DockerError(500, redact(parsed.error));
        onProgress(progress(parsed));
      }
      onProgress(100);
    },

    async inspectImage(ref) {
      try {
        const r = await getJson<{ Id: string; Config?: { Labels?: Record<string, string> | null } }>(
          `/images/${encodeURI(ref)}/json`,
        );
        return { id: r.Id, labels: r.Config?.Labels ?? {} };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async *logs(id, { since, tail, follow, signal }) {
      const query = { follow, stdout: true, stderr: true, timestamps: true, since, tail };
      const body = streamBody('GET', `/containers/${id}/logs${queryString(query)}`, signal, true);
      yield* assembleLines(demuxFrames(body));
    },

    async attachStdin(id) {
      const query = queryString({ stream: true, stdin: true, stdout: false, stderr: false });
      const { req, response } = open('POST', `/containers/${id}/attach${query}`, {
        headers: { Connection: 'Upgrade', Upgrade: 'tcp' },
      });
      const socket = await new Promise<Duplex>((resolve, reject) => {
        req.on('upgrade', (_res, sock, head) => {
          if (head.length > 0) sock.unshift(head);
          resolve(sock);
        });
        response.then(
          (res) => readAll(res).then((body) => reject(toDockerError(res.statusCode ?? 0, body)), reject),
          reject,
        );
      });
      socket.on('error', () => undefined);
      return {
        write: (line) =>
          new Promise<void>((resolve, reject) => {
            socket.write(`${line}\n`, (error) => (error ? reject(error) : resolve()));
          }),
        close: () => {
          socket.destroy();
        },
      };
    },

    async exec(id, argv, { timeoutSec, signal }) {
      const created = await request('POST', `/containers/${id}/exec`, {
        body: { AttachStdout: true, AttachStderr: true, Tty: false, Cmd: argv },
        signal,
      });
      const execId = parse(createSchema, created.json).Id;
      const timeout = AbortSignal.timeout(timeoutSec * 1000);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const out: Record<LogStream, Buffer[]> = { stdout: [], stderr: [] };
      const size: Record<LogStream, number> = { stdout: 0, stderr: 0 };
      try {
        const { response } = open('POST', `/exec/${execId}/start`, {
          body: { Detach: false, Tty: false },
          signal: stop,
        });
        const res = await response;
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) throw toDockerError(status, await readAll(res));
        for await (const frame of demuxFrames(res)) {
          if (frame.stream !== 'stdout' && frame.stream !== 'stderr') continue;
          const room = EXEC_OUTPUT_CAP - size[frame.stream];
          if (room <= 0) continue;
          const part = Buffer.from(frame.data.subarray(0, room));
          out[frame.stream].push(part);
          size[frame.stream] += part.length;
        }
      } catch (error) {
        if (timeout.aborted) throw new DockerError(408, `exec timed out after ${timeoutSec}s`);
        throw error;
      }
      const inspected = parse(execInspectSchema, (await request('GET', `/exec/${execId}/json`, { signal })).json);
      const result: ExecResult = {
        exitCode: inspected.ExitCode ?? -1,
        stdout: Buffer.concat(out.stdout).toString('utf8'),
        stderr: Buffer.concat(out.stderr).toString('utf8'),
      };
      return result;
    },

    async *events({ since, labels, signal }) {
      const filters = { type: ['container'], label: labelFilter(labels) };
      const body = streamBody('GET', `/events${queryString({ since, filters })}`, signal, true);
      for await (const line of ndjsonLines(body)) yield parseEventLine(line);
    },
  };
}
