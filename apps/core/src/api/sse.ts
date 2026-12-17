import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const KEEPALIVE_MS = 15_000;
export const RECHECK_MS = 60_000;
/** A client that lets this much data pile up unread is cut off (security hardening: no unbounded memory). */
export const MAX_BUFFERED_BYTES = 1024 * 1024;

declare module 'fastify' {
  interface FastifyInstance {
    sseStreams: Set<SseStream>;
  }
}

export interface SseMessage {
  event: string;
  id?: string;
  data: unknown;
}

export interface SseStream {
  /** Writes one event; false once the stream is closed (or this write closed it for a full buffer). */
  send(message: SseMessage): boolean;
  /** Runs `fn` once when the stream ends, whoever ends it. Runs at once when it already ended. */
  onClose(fn: () => void): void;
  end(): void;
  readonly closed: boolean;
}

export interface SseOptions {
  /** Called every 60 s; the stream ends when it resolves false or rejects (the session or token is gone). */
  recheck?: () => Promise<boolean>;
  /** Tests only: the recheck and keepalive intervals in milliseconds. */
  intervals?: { recheckMs?: number; keepaliveMs?: number };
}

/** Root only: gives every route a registry of open streams and ends them all in `preClose`, so `close()` returns. */
export function registerSseLifecycle(app: FastifyInstance): void {
  app.decorate('sseStreams', new Set<SseStream>());
  app.addHook('preClose', () => {
    for (const stream of [...app.sseStreams]) stream.end();
  });
}

/** Hijacks the reply and turns it into an event stream. Call it only after every check that can fail with an error. */
export function openSse(request: FastifyRequest, reply: FastifyReply, options: SseOptions = {}): SseStream {
  const raw = reply.raw;
  const registry = request.server.sseStreams;
  reply.hijack();
  raw.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
  });
  raw.write('retry: 2000\n\n');

  const closers: Array<() => void> = [];
  const timers: NodeJS.Timeout[] = [];
  let closed = false;

  const stream: SseStream = {
    get closed() {
      return closed;
    },
    send(message) {
      if (closed) return false;
      let frame = '';
      if (message.id !== undefined) frame += `id: ${message.id}\n`;
      frame += `event: ${message.event}\ndata: ${JSON.stringify(message.data)}\n\n`;
      raw.write(frame);
      if (raw.writableLength > MAX_BUFFERED_BYTES) {
        // end() would wait for the client to read what is buffered; a client that never reads must lose the socket.
        raw.destroy();
        stream.end();
        return false;
      }
      return true;
    },
    onClose(fn) {
      if (closed) fn();
      else closers.push(fn);
    },
    end() {
      if (closed) return;
      closed = true;
      for (const timer of timers) clearInterval(timer);
      registry.delete(stream);
      for (const fn of closers) fn();
      if (!raw.destroyed) raw.end();
    },
  };

  registry.add(stream);
  raw.on('close', () => stream.end());
  raw.on('error', () => stream.end());
  timers.push(
    setInterval(() => {
      if (!closed) raw.write(': keepalive\n\n');
    }, options.intervals?.keepaliveMs ?? KEEPALIVE_MS).unref(),
  );
  const { recheck } = options;
  if (recheck) {
    timers.push(
      setInterval(() => {
        recheck().then(
          (valid) => {
            if (!valid) stream.end();
          },
          () => stream.end(),
        );
      }, options.intervals?.recheckMs ?? RECHECK_MS).unref(),
    );
  }
  return stream;
}
