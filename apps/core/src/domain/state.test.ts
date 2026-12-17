import { describe, expect, it } from 'vitest';

import { deriveState } from './state.ts';
import type { ContainerInfo } from './types.ts';

const t = (min: number, sec = 0) => new Date(Date.UTC(2026, 11, 17, 8, min, sec));

const runningContainer: ContainerInfo = {
  status: 'running',
  health: 'healthy',
  startedAt: t(0),
  finishedAt: null,
  exitCode: null,
  specHash: '0123456789abcdef',
};

describe('deriveState', () => {
  it('row 1: faulted overrides every other row → faulted', () => {
    const result = deriveState({
      installed: true,
      faulted: true,
      activeJob: { kind: 'install', step: 'pull' },
      container: { ...runningContainer, health: 'unhealthy' },
    });

    expect(result).toEqual({ state: 'faulted', flags: [] });
  });

  it('row 2: active install job → installing', () => {
    const result = deriveState({
      installed: false,
      faulted: false,
      activeJob: { kind: 'install', step: 'pull' },
      container: null,
    });

    expect(result).toEqual({ state: 'installing', flags: [] });
  });

  it('row 3: active update-image job → updating', () => {
    const result = deriveState({
      installed: true,
      faulted: false,
      activeJob: { kind: 'update-image', step: 'pull' },
      container: runningContainer,
    });

    expect(result).toEqual({ state: 'updating', flags: [] });
  });

  it('row 4: restart in stop step → stopping', () => {
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: { kind: 'stop', step: 'stop' },
        container: runningContainer,
      }),
    ).toEqual({ state: 'stopping', flags: [] });
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: { kind: 'delete', step: 'stop' },
        container: runningContainer,
      }),
    ).toEqual({ state: 'stopping', flags: [] });
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: { kind: 'restart', step: 'stop' },
        container: runningContainer,
      }),
    ).toEqual({ state: 'stopping', flags: [] });
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: { kind: 'restart', step: 'start' },
        container: runningContainer,
      }),
    ).toEqual({ state: 'running', flags: [] });
  });

  it('row 5: no container → stopped when installed, not-installed otherwise', () => {
    expect(deriveState({ installed: true, faulted: false, activeJob: null, container: null })).toEqual({
      state: 'stopped',
      flags: [],
    });
    expect(deriveState({ installed: false, faulted: false, activeJob: null, container: null })).toEqual({
      state: 'not-installed',
      flags: [],
    });
  });

  it('row 6: running or restarting with health none or healthy → running', () => {
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: null,
        container: { ...runningContainer, health: 'none' },
      }),
    ).toEqual({ state: 'running', flags: [] });
    expect(
      deriveState({
        installed: true,
        faulted: false,
        activeJob: null,
        container: { ...runningContainer, status: 'restarting', health: 'healthy' },
      }),
    ).toEqual({ state: 'running', flags: [] });
  });

  it('row 7: running with health starting → starting', () => {
    const result = deriveState({
      installed: true,
      faulted: false,
      activeJob: null,
      container: { ...runningContainer, health: 'starting' },
    });

    expect(result).toEqual({ state: 'starting', flags: [] });
  });

  it('row 8: running with health unhealthy → running and unhealthy flag', () => {
    const result = deriveState({
      installed: true,
      faulted: false,
      activeJob: null,
      container: { ...runningContainer, health: 'unhealthy' },
    });

    expect(result).toEqual({ state: 'running', flags: ['unhealthy'] });
  });

  it('row 9: any other container status → stopped when installed, not-installed otherwise', () => {
    const exited: ContainerInfo = { ...runningContainer, status: 'exited', health: 'none' };
    expect(deriveState({ installed: true, faulted: false, activeJob: null, container: exited })).toEqual({
      state: 'stopped',
      flags: [],
    });
    expect(deriveState({ installed: false, faulted: false, activeJob: null, container: exited })).toEqual({
      state: 'not-installed',
      flags: [],
    });
  });
});
