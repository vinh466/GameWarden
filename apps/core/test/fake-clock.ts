// A manual Clock for tests: time moves only through advance().
import type { Clock } from '../src/app/ports.ts';

interface Timer {
  due: number;
  seq: number;
  fn: () => void;
}

/**
 * Fake clock. Starts at `start` (epoch by default). `setTimer` schedules on this clock only; `advance(ms)` moves time
 * forward and runs every timer that becomes due, in due order (insertion order on ties). Timers scheduled at or
 * before the current time due immediately on the next `advance`.
 */
export class FakeClock implements Clock {
  private current: number;
  private seq = 0;
  private timers: Timer[] = [];

  constructor(start: Date = new Date(0)) {
    this.current = start.getTime();
  }

  now(): Date {
    return new Date(this.current);
  }

  setTimer(at: Date, fn: () => void): () => void {
    const timer: Timer = { due: Math.max(at.getTime(), this.current), seq: this.seq++, fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((t) => t !== timer);
    };
  }

  /** Moves the wall clock forward without firing timers, as after a suspend or clock jump. */
  jump(ms: number): void {
    if (ms < 0) throw new RangeError('FakeClock.jump: ms must not be negative');
    this.current += ms;
  }

  advance(ms: number): void {
    if (ms < 0) throw new RangeError('FakeClock.advance: ms must not be negative');
    const target = this.current + ms;
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.timers) {
        if (timer.due > target) continue;
        if (next === undefined || timer.due < next.due || (timer.due === next.due && timer.seq < next.seq)) {
          next = timer;
        }
      }
      if (next === undefined) break;
      this.timers = this.timers.filter((t) => t !== next);
      this.current = Math.max(this.current, next.due);
      next.fn();
    }
    this.current = target;
  }
}
