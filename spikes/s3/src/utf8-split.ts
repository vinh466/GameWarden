// Check: a multi-byte UTF-8 character split across two Docker frames (or two event chunks) comes out whole.
import assert from 'node:assert/strict';
import { demux, lines, ndjson } from './engine.ts';

const frame = (stream: number, data: Buffer) => {
  const h = Buffer.alloc(8);
  h[0] = stream;
  h.writeUInt32BE(data.length, 4);
  return Buffer.concat([h, data]);
};

async function* chunks(...bufs: Buffer[]) {
  for (const b of bufs) yield b;
}

const text = Buffer.from('Người chơi Trần Việt joined\n', 'utf8');
const cut = text.indexOf(Buffer.from('ệ', 'utf8')) + 1; // inside the 3-byte "ệ"
const got: string[] = [];
for await (const l of lines(demux(chunks(frame(1, text.subarray(0, cut)), frame(1, text.subarray(cut)))), false)) {
  got.push(l.text);
}
assert.deepEqual(got, ['Người chơi Trần Việt joined']);

const json = Buffer.from('{"name":"Việt"}\n', 'utf8');
const jcut = json.indexOf(Buffer.from('ệ', 'utf8')) + 1;
const events: unknown[] = [];
for await (const e of ndjson(chunks(json.subarray(0, jcut), json.subarray(jcut)))) events.push(e);
assert.deepEqual(events, [{ name: 'Việt' }]);

console.log('utf8-split: ok');
