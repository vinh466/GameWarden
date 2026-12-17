// Stream parsing for the Docker Engine API: multiplexed frames, log lines, newline-delimited JSON, pull progress.
import { StringDecoder } from 'node:string_decoder';
import type { ContainerEvent, LogLine, LogStream } from './types.ts';

export type Frame = { stream: 'stdin' | 'stdout' | 'stderr' | 'system'; data: Uint8Array };

const FRAME_STREAMS = ['stdin', 'stdout', 'stderr', 'system'] as const;
const HEADER_BYTES = 8;

/**
 * Demultiplexes what Docker sends when Tty=false: frames of an 8-byte header (stream type, three zero bytes, payload
 * size as a big-endian uint32) and the payload. A frame can span any number of chunks.
 */
export async function* demuxFrames(source: AsyncIterable<Uint8Array>): AsyncGenerator<Frame> {
  let pending = Buffer.alloc(0);
  for await (const chunk of source) {
    pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
    while (pending.length >= HEADER_BYTES) {
      const size = pending.readUInt32BE(4);
      if (pending.length < HEADER_BYTES + size) break;
      yield {
        stream: FRAME_STREAMS[pending[0] ?? 3] ?? 'system',
        data: pending.subarray(HEADER_BYTES, HEADER_BYTES + size),
      };
      pending = pending.subarray(HEADER_BYTES + size);
    }
  }
}

/** One log line without its timestamp: trailing CR and NUL bytes removed (GF-PALWORLD-006). */
function cleanText(text: string): string {
  return text.replace(/\r$/, '').replaceAll('\0', '');
}

function splitTimestamp(raw: string): { at: string; text: string } {
  const space = raw.indexOf(' ');
  if (space < 0) return { at: raw, text: '' };
  return { at: raw.slice(0, space), text: cleanText(raw.slice(space + 1)) };
}

/**
 * Frames to lines for `timestamps=1` logs. One UTF-8 decoder and one partial line per stream, so a multi-byte
 * character or a line split across frames stays whole (S3 fact 27).
 */
export async function* assembleLines(frames: AsyncIterable<Frame>): AsyncGenerator<LogLine> {
  const decoders = new Map<LogStream, StringDecoder>();
  const partial = new Map<LogStream, string>();
  for await (const frame of frames) {
    if (frame.stream !== 'stdout' && frame.stream !== 'stderr') continue;
    const stream = frame.stream;
    let decoder = decoders.get(stream);
    if (!decoder) {
      decoder = new StringDecoder('utf8');
      decoders.set(stream, decoder);
    }
    const text = (partial.get(stream) ?? '') + decoder.write(Buffer.from(frame.data));
    const parts = text.split('\n');
    partial.set(stream, parts.pop() ?? '');
    for (const part of parts) yield { stream, ...splitTimestamp(part) };
  }
  // Docker sends an unterminated last message when a process exits: flush what is held.
  for (const [stream, decoder] of decoders) {
    const rest = (partial.get(stream) ?? '') + decoder.end();
    if (rest !== '') yield { stream, ...splitTimestamp(rest) };
  }
}

/** Newline-delimited JSON: one decoder, so a character split between chunks stays whole. */
export async function* ndjsonLines(source: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  for await (const chunk of source) {
    const parts = (rest + decoder.write(Buffer.from(chunk))).split('\n');
    rest = parts.pop() ?? '';
    for (const part of parts) if (part.trim() !== '') yield part;
  }
  if (rest.trim() !== '') yield rest;
}

type RawEvent = { id?: string; Action?: string; Actor?: { ID?: string; Attributes?: Record<string, string> } };

/** `timeNano` is above Number.MAX_SAFE_INTEGER: take its digits from the raw line, not from the parsed number. */
export function parseEventLine(line: string): ContainerEvent {
  const raw = JSON.parse(line) as RawEvent;
  return {
    id: raw.Actor?.ID ?? raw.id ?? '',
    action: raw.Action ?? '',
    timeNano: /"timeNano":\s*(\d+)/.exec(line)?.[1] ?? '',
    labels: raw.Actor?.Attributes ?? {},
  };
}

type PullLine = { status?: string; id?: string; progressDetail?: { current?: number; total?: number } };
const LAYER_DONE = /^(Download complete|Pull complete|Already exists|Verifying Checksum)/;

/**
 * Aggregates `POST /images/create` progress lines into 0 to 100 from layer bytes. Feed it each parsed line; it
 * returns the percentage so far and never goes down.
 */
export function createPullProgress(): (line: PullLine) => number {
  const layers = new Map<string, { current: number; total: number }>();
  let best = 0;
  return (line) => {
    if (line.id !== undefined && line.status !== undefined) {
      const layer = layers.get(line.id) ?? { current: 0, total: 0 };
      const total = line.progressDetail?.total;
      if (total !== undefined && total > 0) {
        layer.total = total;
        layer.current = Math.min(line.progressDetail?.current ?? 0, total);
      }
      if (LAYER_DONE.test(line.status)) layer.current = layer.total;
      layers.set(line.id, layer);
    }
    let current = 0;
    let total = 0;
    for (const layer of layers.values()) {
      current += layer.current;
      total += layer.total;
    }
    if (total > 0) best = Math.max(best, Math.min(100, Math.floor((current / total) * 100)));
    return best;
  };
}
