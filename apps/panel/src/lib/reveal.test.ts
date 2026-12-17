import { afterEach, describe, expect, it, vi } from 'vitest';

import { REVEAL_TIMEOUT_MS, createRevealState, revealReducer, startRevealTimer, type RevealState } from './reveal.ts';

describe('reveal state machine', () => {
  it('shows one secret, replaces it when another is shown, and hides it', () => {
    let state = createRevealState();
    state = revealReducer(state, { type: 'show', key: 'adminPassword', value: 'one' });
    expect(state).toEqual({ revealed: { key: 'adminPassword', value: 'one' } });

    state = revealReducer(state, { type: 'show', key: 'serverPassword', value: 'two' });
    expect(state).toEqual({ revealed: { key: 'serverPassword', value: 'two' } });

    state = revealReducer(state, { type: 'hideKey', key: 'adminPassword' });
    expect(state.revealed?.key).toBe('serverPassword');

    state = revealReducer(state, { type: 'hideKey', key: 'serverPassword' });
    expect(state.revealed).toBeNull();

    const empty = revealReducer(state, { type: 'hide' });
    expect(empty).toBe(state);
  });

  it('hides the revealed secret on hide', () => {
    const shown = revealReducer(createRevealState(), { type: 'show', key: 'key', value: 'secret' });

    expect(revealReducer(shown, { type: 'hide' })).toEqual({ revealed: null });
  });
});

describe('reveal timer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears a revealed value after exactly 30 seconds', () => {
    vi.useFakeTimers();
    let state: RevealState = createRevealState();
    state = revealReducer(state, { type: 'show', key: 'adminPassword', value: 'secret' });
    startRevealTimer(() => {
      state = revealReducer(state, { type: 'hide' });
    });

    expect(REVEAL_TIMEOUT_MS).toBe(30_000);
    vi.advanceTimersByTime(29_999);
    expect(state.revealed?.value).toBe('secret');
    vi.advanceTimersByTime(1);
    expect(state.revealed).toBeNull();
  });

  it('cancels the timer when hidden or unmounted before 30 seconds', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const timer = startRevealTimer(onExpire);

    timer.cancel();
    vi.advanceTimersByTime(60_000);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
