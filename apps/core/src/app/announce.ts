import type { AdapterManifest } from '@gamewarden/contracts';

import { runtimeCall, type AppContext } from './context.ts';
import type { JobStep } from './jobs/types.ts';
import { sleep } from './wait-healthy.ts';

export const DEFAULT_ANNOUNCE_WINDOW_MS = 10 * 60_000;
/** Image commands finish within 180 s (image contract). */
const COMMAND_TIMEOUT_SEC = 180;
const MAX_MESSAGE_CHARS = 200;
const MARK_MINUTES = [10, 5, 1] as const;

export function restartAnnouncement(minutes: number | null): string {
  if (minutes === null) return 'Server restarting now. Máy chủ đang khởi động lại ngay bây giờ.';
  return `Server restarts in ${minutes} min. Máy chủ sẽ khởi động lại sau ${minutes} phút.`;
}

/** Every announcement of a countdown, in order (kept ≤ 200 characters). */
export function restartAnnouncements(windowMs: number = DEFAULT_ANNOUNCE_WINDOW_MS): string[] {
  const messages: string[] = [];
  for (const minutes of MARK_MINUTES) {
    if (minutes * 60_000 <= windowMs) messages.push(restartAnnouncement(minutes));
  }
  messages.push(restartAnnouncement(null));
  return messages.map((message) => Array.from(message).slice(0, MAX_MESSAGE_CHARS).join(''));
}

interface TimedMessage {
  atMs: number;
  message: string;
}

function countdownPlan(windowMs: number): TimedMessage[] {
  const plan: TimedMessage[] = [];
  for (const minutes of MARK_MINUTES) {
    const leadMs = minutes * 60_000;
    if (leadMs > windowMs) continue;
    plan.push({ atMs: windowMs - leadMs, message: restartAnnouncement(minutes) });
  }
  plan.push({ atMs: windowMs, message: restartAnnouncement(null) });
  return plan;
}

function parsePlayers(stdout: string): number | null {
  const trimmed = stdout.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
}

/**
 * Countdown and announce before a scheduled or update-check restart. Never fails the job for an announce or
 * players command failure; a cancel (the job's signal) stops it before anything is stopped.
 */
export function announceStep(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobStep {
  return {
    name: 'announce',
    run: async (step) => {
      const playersArgv = adapter.commands?.players;
      const announceArgv = adapter.commands?.announce;
      if (!playersArgv || !announceArgv) {
        step.log('no announce commands on this adapter; restarting without a countdown');
        return;
      }
      const windowMs = ctx.announceWindowMs ?? DEFAULT_ANNOUNCE_WINDOW_MS;
      const warn = (reason: string): void => {
        const message = `announce warning: ${reason}`;
        step.log(`WARNING: ${message}`);
        ctx.logger?.warn({ instanceId, error: reason }, message);
      };

      let players: number | null = null;
      try {
        const result = await runtimeCall(
          step.signal,
          ctx.runtime.exec(instanceId, playersArgv, { timeoutSec: COMMAND_TIMEOUT_SEC, signal: step.signal }),
        );
        if (result.exitCode !== 0) {
          warn(`players command exited with code ${result.exitCode}`);
        } else {
          players = parsePlayers(result.stdout);
          if (players === null) warn('players command printed no number');
        }
      } catch (error) {
        if (step.signal.aborted) throw error;
        warn(error instanceof Error ? error.message : String(error));
      }

      if (players === 0) {
        step.log('players online: 0; restarting now');
        return;
      }
      if (players !== null) step.log(`players online: ${players}`);
      else warn('cannot read the player list; counting down anyway');

      const send = async (message: string): Promise<void> => {
        const limited = Array.from(message).slice(0, MAX_MESSAGE_CHARS).join('');
        try {
          const result = await runtimeCall(
            step.signal,
            ctx.runtime.exec(instanceId, [...announceArgv, limited], {
              timeoutSec: COMMAND_TIMEOUT_SEC,
              signal: step.signal,
            }),
          );
          if (result.exitCode === 0) step.log(`announce: ${limited}`);
          else warn(`announce command exited with code ${result.exitCode}`);
        } catch (error) {
          if (step.signal.aborted) throw error;
          warn(error instanceof Error ? error.message : String(error));
        }
      };

      let elapsedMs = 0;
      for (const entry of countdownPlan(windowMs)) {
        const waitMs = entry.atMs - elapsedMs;
        if (waitMs > 0) await sleep(ctx.clock, waitMs, step.signal);
        elapsedMs = entry.atMs;
        await send(entry.message);
      }
    },
  };
}
