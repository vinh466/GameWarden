import { describe, expect, it } from 'vitest';

import { addToast, MAX_TOASTS, removeToast, type Toast } from './Toaster.tsx';

function toast(id: number): Toast {
  return { id, title: '', message: `message ${id}`, color: 'red' };
}

describe('toaster state', () => {
  it('adds a toast without mutating the previous list', () => {
    const before: Toast[] = [toast(1)];

    const after = addToast(before, toast(2));

    expect(after.map((entry) => entry.id)).toEqual([1, 2]);
    expect(before.map((entry) => entry.id)).toEqual([1]);
  });

  it('keeps only the newest toasts when over the cap', () => {
    let toasts: Toast[] = [];
    for (let id = 1; id <= MAX_TOASTS + 2; id += 1) toasts = addToast(toasts, toast(id));

    expect(toasts).toHaveLength(MAX_TOASTS);
    expect(toasts.map((entry) => entry.id)).toEqual(Array.from({ length: MAX_TOASTS }, (_, index) => index + 3));
  });

  it('removes a toast by id and leaves the others alone', () => {
    const before = [toast(1), toast(2), toast(3)];

    const after = removeToast(before, 2);

    expect(after.map((entry) => entry.id)).toEqual([1, 3]);
    expect(before).toHaveLength(3);
    expect(removeToast(before, 99).map((entry) => entry.id)).toEqual([1, 2, 3]);
  });
});
