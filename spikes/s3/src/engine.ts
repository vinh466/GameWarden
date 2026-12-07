// Thin Docker Engine API client over the unix socket: node:http only, no dependencies.
// This is the "own client" option of spike S3; dockerode.ts is the other one.
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

export const SOCKET = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock';
// Pin the API version so a daemon upgrade cannot change shapes under Core. Docker 29.6 serves 1.40 to 1.55.
export const API = process.env.DOCKER_API ?? 'v1.47';

export class DockerError extends Error {
  readonly status: number;
  constructor(status: number, method: string, path: string, message: string) {
    super(`${method} ${path} -> ${status}: ${message}`);
    this.status = status;
  }
}

type Query = Record<string, string | number | boolean | undefined | object>;

export function qs(query: Query = {}): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    const s = typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(s)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function open(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return http.request({
    socketPath: SOCKET,
    method,
    path: `/${API}${path}`,
    headers: {
      Host: 'docker',
      ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(data.length) } : {}),
      ...headers,
    },
  }).end(data);
}

async function readAll(res: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of res) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** One request, whole body. JSON is parsed; 204 gives undefined; >= 400 throws DockerError with Docker's message. */
export async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await new Promise<http.IncomingMessage>((ok, fail) => {
    open(method, path, body).on('response', ok).on('error', fail);
  });
  const buf = await readAll(res);
  const status = res.statusCode ?? 0;
  if (status >= 400) {
    let msg = buf.toString();
    try {
      msg = (JSON.parse(msg) as { message: string }).message;
    } catch {}
    throw new DockerError(status, method, path, msg);
  }
  if (!buf.length) return undefined as T;
  const type = res.headers['content-type'] ?? '';
  return (type.includes('json') ? JSON.parse(buf.toString()) : buf) as T;
}

/** A streaming GET (logs follow, events, stats stream). The caller reads the response; abort with the signal. */
export async function stream(path: string, signal?: AbortSignal): Promise<http.IncomingMessage> {
  const req = open('GET', path);
  if (signal) signal.addEventListener('abort', () => req.destroy(), { once: true });
  const res = await new Promise<http.IncomingMessage>((ok, fail) => req.on('response', ok).on('error', fail));
  const status = res.statusCode ?? 0;
  if (status >= 400) throw new DockerError(status, 'GET', path, (await readAll(res)).toString());
  return res;
}

/** POST /containers/{id}/attach as a hijacked connection: the raw socket after "101 UPGRADED". */
export async function attach(id: string, query: Query): Promise<Duplex> {
  const req = open('POST', `/containers/${id}/attach${qs(query)}`, undefined, {
    Connection: 'Upgrade',
    Upgrade: 'tcp',
  });
  return new Promise((ok, fail) => {
    req.on('upgrade', (_res, socket, head) => {
      if (head.length) socket.unshift(head);
      ok(socket);
    });
    req.on('response', async (res) => {
      fail(new DockerError(res.statusCode ?? 0, 'POST', 'attach', (await readAll(res)).toString()));
    });
    req.on('error', fail);
  });
}

export type Frame = { stream: 'stdout' | 'stderr' | 'stdin' | 'system'; data: Buffer };
const STREAMS = ['stdin', 'stdout', 'stderr', 'system'] as const;

/**
 * Demultiplexes the stream Docker sends when Tty=false: frames of an 8-byte header
 * [stream type, 0, 0, 0, size as uint32 big-endian] and `size` bytes. A frame can span chunks.
 */
export async function* demux(source: AsyncIterable<Buffer>): AsyncGenerator<Frame> {
  let buf: Buffer = Buffer.alloc(0);
  for await (const chunk of source) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 8) {
      const size = buf.readUInt32BE(4);
      if (buf.length < 8 + size) break;
      yield { stream: STREAMS[buf[0]] ?? 'system', data: buf.subarray(8, 8 + size) };
      buf = buf.subarray(8 + size);
    }
  }
}

export type Line = { stream: Frame['stream']; ts?: string; text: string };

/**
 * Frames to lines. With timestamps=1 each line starts with an RFC 3339 nano timestamp and a space.
 * One StringDecoder per stream: a multi-byte UTF-8 character split across two frames stays whole.
 */
export async function* lines(frames: AsyncIterable<Frame>, timestamps: boolean): AsyncGenerator<Line> {
  const partial: Record<string, string> = {};
  const decoders: Record<string, StringDecoder> = {};
  for await (const f of frames) {
    const decoder = (decoders[f.stream] ??= new StringDecoder('utf8'));
    const text = (partial[f.stream] ?? '') + decoder.write(f.data);
    const parts = text.split('\n');
    partial[f.stream] = parts.pop() ?? '';
    for (const p of parts) {
      if (!timestamps) {
        yield { stream: f.stream, text: p };
        continue;
      }
      const sp = p.indexOf(' ');
      yield { stream: f.stream, ts: p.slice(0, sp), text: p.slice(sp + 1) };
    }
  }
}

/** Newline-delimited JSON (events, stats stream). */
export async function* ndjson<T>(source: AsyncIterable<Buffer>, parse: (line: string) => T = JSON.parse): AsyncGenerator<T> {
  let rest = '';
  const decoder = new StringDecoder('utf8');
  for await (const chunk of source) {
    const parts = (rest + decoder.write(chunk)).split('\n');
    rest = parts.pop() ?? '';
    for (const p of parts) if (p.trim()) yield parse(p);
  }
}

/**
 * An event line. `timeNano` is above Number.MAX_SAFE_INTEGER, so JSON.parse rounds it; keep the exact digits as a
 * string (`nano`) for `since` and for de-duplication.
 */
export function parseEvent(line: string): DockerEvent {
  const e = JSON.parse(line) as DockerEvent;
  e.nano = /"timeNano":(\d+)/.exec(line)?.[1] ?? '';
  return e;
}

/** "1796659518268529423" -> "1796659518.268529423", Docker's `since` form. */
export const nanoToSince = (nano: string) => `${nano.slice(0, -9)}.${nano.slice(-9)}`;

/** RFC 3339 nano timestamp ("2026-12-07T10:00:00.123456789Z") to Docker's `since` form "seconds.nanoseconds". */
export function sinceArg(ts: string): string {
  const m = /^(.*?)(?:\.(\d+))?Z$/.exec(ts);
  if (!m) throw new Error(`bad timestamp ${ts}`);
  const secs = Math.floor(Date.parse(`${m[1]}Z`) / 1000);
  return `${secs}.${(m[2] ?? '').padEnd(9, '0')}`;
}

/** Compares two RFC 3339 nano timestamps in UTC ("Z") by value. */
export function tsCompare(a: string, b: string): number {
  const [sa, na] = sinceArg(a).split('.');
  const [sb, nb] = sinceArg(b).split('.');
  return Number(sa) - Number(sb) || Number(na) - Number(nb);
}

export type DockerEvent = {
  Type: string;
  Action: string;
  Actor: { ID: string; Attributes: Record<string, string> };
  time: number;
  timeNano: number;
  nano: string;
};
