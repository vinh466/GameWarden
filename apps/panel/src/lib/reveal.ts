export const REVEAL_TIMEOUT_MS = 30_000;

export interface RevealedSecret {
  key: string;
  value: string;
}

export interface RevealState {
  revealed: RevealedSecret | null;
}

export function createRevealState(): RevealState {
  return { revealed: null };
}

export type RevealEvent =
  { type: 'show'; key: string; value: string } | { type: 'hide' } | { type: 'hideKey'; key: string };

/** One revealed secret at a time; showing another replaces it. */
export function revealReducer(state: RevealState, event: RevealEvent): RevealState {
  switch (event.type) {
    case 'show':
      return { revealed: { key: event.key, value: event.value } };
    case 'hide':
      return state.revealed === null ? state : createRevealState();
    case 'hideKey':
      return state.revealed?.key === event.key ? createRevealState() : state;
  }
}

export interface RevealTimer {
  cancel(): void;
}

/** Starts the 30 s clear timer; the returned cancel clears it on hide and on unmount. */
export function startRevealTimer(onExpire: () => void, timeoutMs: number = REVEAL_TIMEOUT_MS): RevealTimer {
  const handle = setTimeout(onExpire, timeoutMs);
  return {
    cancel() {
      clearTimeout(handle);
    },
  };
}
