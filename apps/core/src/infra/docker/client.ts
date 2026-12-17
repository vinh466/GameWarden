// A thin Docker Engine API client on node:http over the unix socket (S3 note: no dockerode).
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { redact } from '../../shared/redact.ts';
import { assembleLines, createPullProgress, demuxFrames, ndjsonLines, parseEventLine } from './streams.ts';
import type {
  ContainerInspect,
  ContainerSummary,
  DockerClient,
  DockerClientOptions,
  DockerInfo,
  DockerVersion,
  ExecResult,
  LogStream,
} from './types.ts';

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
    init: { body?: unknown; okStatuses?: number[] } = {},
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

    version: () => getJson<DockerVersion>('/version'),

    async info(): Promise<DockerInfo> {
      const [version, info] = await Promise.all([
        getJson<DockerVersion>('/version'),
        getJson<Omit<DockerInfo, 'ApiVersion'>>('/info'),
      ]);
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
      const r = await getJson<ContainerInspect>(`/containers/${id}/json`);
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
        HostConfig: { Memory: r.HostConfig.Memory },
      };
    },

    async createContainer(name, body) {
      const r = await request('POST', `/containers/create${queryString({ name })}`, { body });
      return { id: (r.json as { Id: string }).Id };
    },

    startContainer: (id) => lifecycle(id, 'start'),
    stopContainer: (id, timeoutSec) => lifecycle(id, 'stop', { t: timeoutSec }),
    killContainer: (id) => lifecycle(id, 'kill'),

    async removeContainer(id, { force }) {
      await request('DELETE', `/containers/${id}${queryString({ force, v: true })}`);
    },

    async waitContainer(id) {
      const r = await request('POST', `/containers/${id}/wait${queryString({ condition: 'not-running' })}`);
      return { exitCode: (r.json as { StatusCode: number }).StatusCode };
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
        response.then(async (res) => reject(toDockerError(res.statusCode ?? 0, await readAll(res))), reject);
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
      });
      const execId = (created.json as { Id: string }).Id;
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
      const inspected = await getJson<{ ExitCode: number | null }>(`/exec/${execId}/json`);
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
