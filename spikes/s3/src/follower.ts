// Plays "Core" for check 2: follows one container's console and appends every line to a file, then gets SIGKILLed by
// core-restart.ts and started again.
//   node src/follower.ts logs   <container> <out-file>   resumes from a cursor file (<out-file>.cursor)
//   node src/follower.ts attach <container> <out-file>   attach stream; nothing to resume from
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stream, attach, demux, lines, qs, sinceArg, tsCompare } from './engine.ts';

const [mode, container, out] = process.argv.slice(2);
const cursorFile = `${out}.cursor`;

if (mode === 'logs') {
  // The cursor is the Docker timestamp of the last line written plus how many lines carried exactly that timestamp,
  // so a resume can ask Docker from that timestamp (inclusive) and drop what it already has.
  let cursor: { ts: string; n: number } | undefined = existsSync(cursorFile)
    ? JSON.parse(readFileSync(cursorFile, 'utf8'))
    : undefined;
  // `since` goes through a float on Docker's side (see the research note), so ask from one second earlier and filter.
  const since = cursor ? sinceArg(cursor.ts).replace(/^\d+/, (s) => String(Number(s) - 1)) : undefined;
  const query = { follow: true, stdout: true, stderr: true, timestamps: true, ...(since ? { since } : { tail: 'all' }) };
  const res = await stream(`/containers/${container}/logs${qs(query)}`);
  const from = cursor;
  let skipAtCursor = from?.n ?? 0;
  for await (const l of lines(demux(res), true)) {
    const ts = l.ts!;
    if (from) {
      const c = tsCompare(ts, from.ts);
      if (c < 0) continue;
      if (c === 0 && skipAtCursor > 0) {
        skipAtCursor--;
        continue;
      }
    }
    appendFileSync(out, `${ts} ${l.stream} ${l.text}\n`);
    cursor = cursor && cursor.ts === ts ? { ts, n: cursor.n + 1 } : { ts, n: 1 };
    writeFileSync(cursorFile, JSON.stringify(cursor));
  }
} else if (mode === 'attach') {
  // stdin as well as output, like a console that both reads and writes, to see what a SIGKILL does to the container
  const sock = await attach(container, { stream: true, stdin: true, stdout: true, stderr: true });
  for await (const l of lines(demux(sock), false)) appendFileSync(out, `- ${l.stream} ${l.text}\n`);
} else {
  throw new Error(`unknown mode ${mode}`);
}
