import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { assembleLines, createPullProgress, demuxFrames, parseEventLine } from './streams.ts';
import type { LogLine } from './types.ts';

function frame(stream: number, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data]);
}

function chunks(...parts: Buffer[]): AsyncIterable<Buffer> {
  return Readable.from(parts);
}

async function lines(...parts: Buffer[]): Promise<LogLine[]> {
  const out: LogLine[] = [];
  for await (const line of assembleLines(demuxFrames(chunks(...parts)))) out.push(line);
  return out;
}

const TS = '2026-12-17T10:00:00.123456789Z';

describe('streams', () => {
  it('a frame split across three chunks', async () => {
    const whole = frame(1, Buffer.from(`${TS} hello world\n`));
    const frames: string[] = [];
    for await (const f of demuxFrames(chunks(whole.subarray(0, 3), whole.subarray(3, 12), whole.subarray(12)))) {
      frames.push(`${f.stream}:${Buffer.from(f.data).toString()}`);
    }
    expect(frames).toEqual([`stdout:${TS} hello world\n`]);
  });

  it('a 3-byte UTF-8 character split between frames', async () => {
    const text = Buffer.from(`${TS} Trần Việt joined\n`, 'utf8');
    const cut = text.indexOf(Buffer.from('ệ', 'utf8')) + 1;
    const got = await lines(frame(1, text.subarray(0, cut)), frame(1, text.subarray(cut)));
    expect(got).toEqual([{ at: TS, stream: 'stdout', text: 'Trần Việt joined' }]);
  });

  it('two lines in one frame, and a line finished by the next frame', async () => {
    const got = await lines(frame(1, Buffer.from(`${TS} one\n${TS} two\n${TS} th`)), frame(1, Buffer.from('ree\n')));
    expect(got.map((l) => l.text)).toEqual(['one', 'two', 'three']);
  });

  it('flushes an unterminated last line', async () => {
    const got = await lines(frame(1, Buffer.from(`${TS} one\n${TS} last words, no newline`)));
    expect(got.map((l) => l.text)).toEqual(['one', 'last words, no newline']);
  });

  it('keeps stdout and stderr apart', async () => {
    const got = await lines(frame(1, Buffer.from(`${TS} out\n`)), frame(2, Buffer.from(`${TS} err\n`)));
    expect(got.map((l) => `${l.stream}:${l.text}`)).toEqual(['stdout:out', 'stderr:err']);
  });

  it('CR and NUL removed', async () => {
    const got = await lines(frame(1, Buffer.from(`${TS} a\0b\0c\r\n`)));
    expect(got).toEqual([{ at: TS, stream: 'stdout', text: 'abc' }]);
  });

  it('timestamp parsed', async () => {
    const got = await lines(frame(2, Buffer.from(`${TS} some text with spaces\n`)));
    expect(got[0]?.at).toBe(TS);
    expect(got[0]?.text).toBe('some text with spaces');
  });

  it('event timeNano keeps its exact digits', () => {
    const line =
      '{"Type":"container","Action":"die","Actor":{"ID":"abc","Attributes":{"exitCode":"0","k":"v"}},"timeNano":1796659634198600001}';
    expect(parseEventLine(line)).toEqual({
      id: 'abc',
      action: 'die',
      timeNano: '1796659634198600001',
      labels: { exitCode: '0', k: 'v' },
    });
  });
});

describe('pull progress', () => {
  it('aggregates layer bytes from recorded lines', () => {
    const progress = createPullProgress();
    const recorded = [
      '{"status":"Pulling from library/x","id":"latest"}',
      '{"status":"Pulling fs layer","progressDetail":{},"id":"aaa"}',
      '{"status":"Pulling fs layer","progressDetail":{},"id":"bbb"}',
      '{"status":"Downloading","progressDetail":{"current":50,"total":100},"id":"aaa"}',
      '{"status":"Downloading","progressDetail":{"current":100,"total":300},"id":"bbb"}',
      '{"status":"Downloading","progressDetail":{"current":100,"total":100},"id":"aaa"}',
      '{"status":"Download complete","progressDetail":{},"id":"aaa"}',
      '{"status":"Downloading","progressDetail":{"current":300,"total":300},"id":"bbb"}',
      '{"status":"Pull complete","progressDetail":{},"id":"bbb"}',
      '{"status":"Status: Downloaded newer image for x:latest"}',
    ].map((l) => JSON.parse(l) as Parameters<typeof progress>[0]);
    const seen = recorded.map((l) => progress(l));
    expect(seen).toEqual([0, 0, 0, 50, 50, 50, 50, 100, 100, 100]);
  });

  it('never goes down when a new layer appears', () => {
    const progress = createPullProgress();
    progress({ status: 'Downloading', id: 'a', progressDetail: { current: 100, total: 100 } });
    expect(progress({ status: 'Downloading', id: 'b', progressDetail: { current: 0, total: 100 } })).toBe(100);
  });
});
