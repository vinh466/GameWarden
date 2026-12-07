// Check 7: a game console relayed as Server-Sent Events, with console input over REST. node:http only.
//   GET  /console          text/event-stream; one event per console line, id = Docker's log timestamp.
//                          Honours Last-Event-ID: from the ring buffer, or from Docker's logs when it is older.
//   POST /console/input    body: one command line; written to the container's stdin. 202 when written.
import http from 'node:http';
import type { Duplex } from 'node:stream';
import { call, stream, attach, demux, lines, qs, sinceArg, tsCompare, DockerError } from './engine.ts';
import { createContainer, inspect, say, sleep } from './common.ts';

const GAME = process.env.S3_GAME ?? 'gw-s3-sse-game';
const PORT = Number(process.env.PORT ?? 8080);
const RING = Number(process.env.S3_RING ?? 200); // lines kept by "Core" per instance
const HISTORY = 20; // lines sent to a client that has no Last-Event-ID

type Entry = { id: string; ts: string; stream: string; text: string };
const ring: Entry[] = [];
type Client = { res: http.ServerResponse; replaying: boolean; pending: Entry[]; lastId?: string };
const clients = new Set<Client>();

// --- the container: create it once; after a Core restart it is found running and only re-attached (REQ-LC-008) ---
try {
  await inspect(GAME);
} catch (e) {
  if (!(e instanceof DockerError && e.status === 404)) throw e;
  await createContainer({ name: GAME, env: { FAKE_TICK: '1', FAKE_SPAM_LINES: '300' } });
}
if (!(await inspect(GAME)).State.Running) await call('POST', `/containers/${GAME}/start`);

// Ids: the Docker timestamp; a second line with the same timestamp gets "~1", "~2", ... (not seen in the spike).
let last: { ts: string; n: number } | undefined;
const idFor = (ts: string) => {
  last = last?.ts === ts ? { ts, n: last.n + 1 } : { ts, n: 0 };
  return last.n ? `${ts}~${last.n}` : ts;
};
const tsOf = (id: string) => id.split('~')[0];
const cmpId = (a: string, b: string) => tsCompare(tsOf(a), tsOf(b)) || Number(a.split('~')[1] ?? 0) - Number(b.split('~')[1] ?? 0);

const frame = (e: Entry) => `id: ${e.id}\nevent: line\ndata: ${JSON.stringify({ stream: e.stream, text: e.text })}\n\n`;
function send(c: Client, e: Entry) {
  if (c.lastId && cmpId(e.id, c.lastId) <= 0) return; // never twice, never backwards
  c.res.write(frame(e));
  c.lastId = e.id;
}

// --- follow the container's log; re-open from the last timestamp whenever the stream ends (stop, restart) ---
(async () => {
  for (;;) {
    try {
      const since = last ? sinceArg(last.ts).replace(/^\d+/, (s) => String(Number(s) - 1)) : undefined;
      const r = await stream(
        `/containers/${GAME}/logs${qs({ follow: true, stdout: true, stderr: true, timestamps: true, ...(since ? { since } : { tail: RING }) })}`,
      );
      const from = last;
      for await (const l of lines(demux(r), true)) {
        if (from && tsCompare(l.ts!, from.ts) <= 0) continue; // overlap of the re-open
        const e: Entry = { id: idFor(l.ts!), ts: l.ts!, stream: l.stream, text: l.text };
        ring.push(e);
        if (ring.length > RING) ring.shift();
        for (const c of clients) (c.replaying ? c.pending.push(e) : send(c, e));
      }
    } catch (e) {
      say(`log follow failed: ${(e as Error).message}`);
    }
    await sleep(1000);
  }
})();

// --- stdin: one hijacked attach (stdin only), opened on first use and again after it closes ---
let stdin: Duplex | undefined;
async function writeLine(line: string) {
  if (!stdin || stdin.destroyed) {
    stdin = await attach(GAME, { stream: true, stdin: true, stdout: false, stderr: false });
    stdin.on('error', () => stdin?.destroy());
  }
  stdin.write(`${line}\n`);
}

async function replay(c: Client, lastEventId: string | undefined): Promise<string> {
  if (!lastEventId) {
    for (const e of ring.slice(-HISTORY)) send(c, e);
    return 'history';
  }
  const i = ring.findIndex((e) => e.id === lastEventId);
  if (i >= 0) {
    for (const e of ring.slice(i + 1)) send(c, e);
    return `ring (${ring.length - i - 1} lines)`;
  }
  if (ring.length && cmpId(lastEventId, ring[0].id) < 0) {
    // Older than the ring: read the gap from Docker's log (it keeps the whole container log, rotated by size).
    c.lastId = lastEventId;
    const since = sinceArg(tsOf(lastEventId));
    const r = await stream(`/containers/${GAME}/logs${qs({ stdout: true, stderr: true, timestamps: true, since })}`);
    let n = 0;
    for await (const l of lines(demux(r), true)) {
      if (tsCompare(l.ts!, ring[0].ts) >= 0) break;
      if (tsCompare(l.ts!, tsOf(lastEventId)) <= 0) continue;
      send(c, { id: l.ts!, ts: l.ts!, stream: l.stream, text: l.text });
      n++;
    }
    r.destroy();
    for (const e of ring) send(c, e);
    return `docker logs (${n} lines) + ring (${ring.length})`;
  }
  // Unknown or newer id (another container, a clock change): tell the client to start over.
  c.res.write('event: reset\ndata: {}\n\n');
  for (const e of ring.slice(-HISTORY)) send(c, e);
  return 'reset + history';
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'GET' && url.pathname === '/console') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      const c: Client = { res, replaying: true, pending: [] };
      clients.add(c);
      const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
      req.on('close', () => {
        clients.delete(c);
        clearInterval(keepAlive);
      });
      const lastEventId = (req.headers['last-event-id'] as string | undefined) ?? url.searchParams.get('lastEventId') ?? undefined;
      const how = await replay(c, lastEventId);
      for (const e of c.pending) send(c, e);
      c.pending = [];
      c.replaying = false;
      say(`client connected, Last-Event-ID=${lastEventId ?? '-'}: replay from ${how}`);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/console/input') {
      let body = '';
      for await (const ch of req) body += ch;
      const line = body.replace(/[\r\n]+$/, '');
      if (!line || line.length > 512 || /[\r\n]/.test(line)) {
        res.writeHead(400).end('one line, at most 512 characters\n');
        return;
      }
      await writeLine(line);
      res.writeHead(202).end();
      return;
    }
    res.writeHead(404).end();
  })
  .listen(PORT, () => say(`sse: listening on ${PORT}, game ${GAME}, ring ${RING}`));
