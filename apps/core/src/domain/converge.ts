import { CRASH_WINDOW_MS } from './crash.ts';
import type { ContainerInfo, CrashRecord, Desired, State } from './types.ts';

export interface ConvergeInput {
  desired: Desired;
  state: State;
  container: ContainerInfo | null;
  crash: CrashRecord;
  now: Date;
  coreStartedAt: Date;
  readinessTimeoutSec: number;
  specHash: string;
}

export type ConvergeAction =
  | { kind: 'none' }
  | { kind: 'start'; recreate: boolean }
  | { kind: 'stop' }
  | { kind: 'wait'; until: Date }
  | { kind: 'crash'; exitCode: number | null; finishedAt: Date }
  | { kind: 'readiness-timeout' }
  | { kind: 'reset-crashes' };

export function planConverge(input: ConvergeInput): ConvergeAction {
  const { desired, state, container, crash, now, coreStartedAt, readinessTimeoutSec, specHash } = input;

  if (state === 'faulted' || state === 'installing' || state === 'updating' || state === 'stopping') {
    return { kind: 'none' };
  }
  if (state === 'not-installed') {
    return { kind: 'none' };
  }

  if (desired === 'stopped') {
    return state === 'running' || state === 'starting' ? { kind: 'stop' } : { kind: 'none' };
  }

  if (state === 'running') {
    const runningSince = crash.runningSince;
    if (runningSince !== null && crash.count > 0 && now.getTime() - runningSince.getTime() > CRASH_WINDOW_MS) {
      return { kind: 'reset-crashes' };
    }
    return { kind: 'none' };
  }

  if (state === 'starting') {
    const startedAt = container?.startedAt ?? null;
    if (startedAt !== null && now.getTime() - startedAt.getTime() > readinessTimeoutSec * 1000) {
      return { kind: 'readiness-timeout' };
    }
    return { kind: 'none' };
  }

  if (container !== null && container.finishedAt !== null) {
    const finishedAt = container.finishedAt;
    const exitedAfterCoreStart = finishedAt.getTime() > coreStartedAt.getTime();
    const newerThanLastExit = crash.lastExitAt === null || finishedAt.getTime() > crash.lastExitAt.getTime();
    if (exitedAfterCoreStart && newerThanLastExit) {
      return { kind: 'crash', exitCode: container.exitCode, finishedAt };
    }
  }

  const nextRestartAt = crash.nextRestartAt;
  if (nextRestartAt !== null && nextRestartAt.getTime() > now.getTime()) {
    return { kind: 'wait', until: nextRestartAt };
  }

  return { kind: 'start', recreate: container !== null && container.specHash !== specHash };
}
