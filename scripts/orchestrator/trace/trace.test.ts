// node --test scripts/orchestrator/trace/
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { audit, derive, numbers, scrub, type TraceEvent } from './events.ts';
import { lastActivity } from './live.ts';
import { boardBody, eventComment, packetBody } from './render.ts';

let seq = 0;
const ev = (packet: string, kind: TraceEvent['kind'], extra: Partial<TraceEvent> = {}): TraceEvent => {
  seq += 1;
  return { id: `e${seq}`, ts: new Date(Date.UTC(2026, 11, 18, 0, seq)).toISOString(), packet, kind, ...extra };
};

const twoRounds = (): TraceEvent[] => [
  ev('M5-02', 'dispatch', { worker: 'opencode', model: 'deepseek-v4.1-flash' }),
  ev('M5-02', 'done', { minutes: 40 }),
  ev('M5-02', 'verify', { result: 'pass', tests: { unit: 625, docker: 34 } }),
  ev('M5-02', 'review', { by: 'claude-reviewer', verdict: 'changes', counts: { blocker: 1, should: 6, nit: 4 } }),
  ev('M5-02', 'dispatch', { round: 2 }),
  ev('M5-02', 'done', { minutes: 26 }),
  ev('M5-02', 'verify', { result: 'pass' }),
  ev('M5-02', 'review', { by: 'claude-reviewer', verdict: 'changes', counts: { should: 1 } }),
  ev('M5-02', 'fix', { title: 'Docker down at start' }),
  ev('M5-02', 'verify', { result: 'pass' }),
  ev('M5-02', 'check', { by: 'browser walk', result: 'pass', title: 'Schedules walk' }),
  ev('M5-02', 'merge', { pr: 68 }),
];

test('derive follows the loop to merged and sums rounds, minutes and findings', () => {
  const v = derive(twoRounds()).get('M5-02');
  assert.ok(v);
  assert.equal(v.state, 'merged');
  assert.equal(v.round, 2);
  assert.equal(v.minutes, 66);
  assert.deepEqual(v.findings, { blocker: 1, should: 7, nit: 4 });
  assert.equal(v.pr, 68);
  assert.equal(v.worker, 'opencode');
});

test('derive: states in flight', () => {
  const s = (events: TraceEvent[]) => derive(events).get('M5-06')?.state;
  const d = ev('M5-06', 'dispatch', { worker: 'opencode' });
  assert.equal(s([d]), 'running');
  assert.equal(s([d, ev('M5-06', 'done', { minutes: 3 })]), 'verifying');
  assert.equal(s([d, ev('M5-06', 'done'), ev('M5-06', 'verify', { result: 'fail' })]), 'fixing');
  assert.equal(s([d, ev('M5-06', 'done'), ev('M5-06', 'verify', { result: 'pass' })]), 'reviewing');
  assert.equal(s([d, ev('M5-06', 'blocked', { title: 'no image' })]), 'blocked');
});

test('numbers per milestone count first pass, rounds and who found what', () => {
  const events = [
    ...twoRounds(),
    ev('M5-06', 'dispatch', { worker: 'opencode' }),
    ev('M5-06', 'done', { minutes: 10 }),
    ev('M5-06', 'verify', { result: 'pass' }),
    ev('M5-06', 'review', { by: 'orchestrator', verdict: 'approve' }),
    ev('M5-06', 'merge', { pr: 75 }),
    ev('M4-09', 'dispatch'),
  ];
  const [m5] = numbers(events);
  assert.ok(m5);
  assert.equal(m5.milestone, 'M5');
  assert.equal(m5.merged, 2);
  assert.equal(m5.firstPass, 1);
  assert.equal(m5.rounds, 3);
  assert.equal(m5.minutes, 76);
  assert.deepEqual(m5.bySource, { 'claude-reviewer': 8 });
  assert.equal(numbers(events).length, 1, 'M4-09 is not merged');
});

test('audit flags a merge without a passing verify after the last change, or without a review', () => {
  assert.deepEqual(audit(twoRounds()), []);
  const noVerifyAfterFix = [
    ev('M3-09', 'dispatch'),
    ev('M3-09', 'verify', { result: 'pass' }),
    ev('M3-09', 'review', { verdict: 'approve' }),
    ev('M3-09', 'fix'),
    ev('M3-09', 'merge', { pr: 1 }),
  ];
  assert.deepEqual(
    audit(noVerifyAfterFix).map((a) => a.problem),
    ['merged without a passing verify after the last change'],
  );
  const noReview = [ev('M3-08', 'dispatch'), ev('M3-08', 'verify', { result: 'pass' }), ev('M3-08', 'merge', { pr: 2 })];
  assert.deepEqual(audit(noReview).map((a) => a.problem), ['merged without a review']);
});

test('scrub removes local paths and secret-looking values', () => {
  const out = scrub(
    'see /home/u/work/repo/apps/x.ts and /home/u/.cache; token=abcdef123456 ghp_abcdefghijklmnopqrstuvwxyz0123',
    '/home/u',
    '/home/u/work/repo',
  );
  assert.equal(out, 'see apps/x.ts and ~/.cache; token=[redacted] [redacted]');
});

test('event comments are one heading, one fact line and the body', () => {
  const c = eventComment(
    ev('M5-02', 'review', { by: 'claude-reviewer', verdict: 'changes', counts: { blocker: 1, should: 6, nit: 4 }, body: '- blocker: x' }),
  );
  const lines = c.split('\n');
  assert.match(lines[0] ?? '', /^### 🔍 Review: changes needed$/);
  assert.match(lines[1] ?? '', /^`2026-12-18 \d\d:\d\d UTC` · claude-reviewer · 1 blocker · 6 should-fix · 4 nit$/);
  assert.ok(c.includes('- blocker: x'));
  assert.match(c, /<!-- trace:e\d+ -->$/);
});

test('packet header and board render without placeholders', () => {
  const events = twoRounds();
  const views = [...derive(events).values()];
  const header = packetBody({ id: 'M5-02', title: 'Scheduler', milestone: 'M5', size: 'L', risk: 'medium' }, views[0], new Date());
  assert.ok(header.includes('✅ merged'));
  const board = boardBody({
    now: new Date(Date.UTC(2026, 11, 18, 6)),
    views,
    issueOf: () => 80,
    titleOf: () => 'Scheduler',
    live: [],
    numbers: numbers(events),
    audit: audit(events),
    owner: [{ number: 81, title: 'Tag v0.5.0', state: 'OPEN' }],
    process: [{ number: 82, title: 'Trace system', state: 'CLOSED' }],
    slips: [ev('orchestrator', 'slip', { title: 'dispatched with &' })],
  });
  for (const part of ['## In flight', 'Nothing running.', '#81 Tag v0.5.0', '#80 M5-02 Scheduler', '| M5 | 1 | 0 of 1 | 2.0 | 33 |', '✅ Every merged', '- [x] #82', 'dispatched with &'])
    assert.ok(board.includes(part), `board misses: ${part}`);
  assert.ok(!/undefined|NaN/.test(board));
});

test('lastActivity names the last tool call relative to the worktree', () => {
  const act = lastActivity(
    {
      messages: [
        { content: [{ type: 'tool', name: 'read', state: { input: { filePath: '/w/.worktrees/M5-06/a.ts' } } }] },
        { time: { completed: 5 }, content: [{ type: 'tool', name: 'bash', state: { input: { command: 'pnpm check\nmore' } } }] },
      ],
    },
    '/w/.worktrees/M5-06',
  );
  assert.deepEqual(act, { text: 'bash pnpm check', at: 5 });
});

test('no repeated facts: verify with a title, dispatch titled with the packet id', () => {
  const v = eventComment(ev('M5-06', 'verify', { result: 'pass', title: '661 unit · 38 Docker', tests: { unit: 661, docker: 38 } }));
  assert.equal(v.split('661 unit').length - 1, 1);
  const d = eventComment(ev('M5-06', 'dispatch', { round: 1, worker: 'opencode', title: 'M5-06' }));
  assert.match(d.split('\n')[0] ?? '', /^### 🚀 Round 1 · dispatched$/);
  const f = eventComment(ev('M5-06', 'dispatch', { round: 2, worker: 'opencode', title: 'M5-06-fix1' }));
  assert.match(f.split('\n')[0] ?? '', /dispatched — M5-06-fix1$/);
});
