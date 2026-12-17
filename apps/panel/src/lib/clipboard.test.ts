import { describe, expect, it, vi } from 'vitest';

import { copyTextWith, copyViaTextarea, type ClipboardTextarea, type TextareaDocument } from './clipboard.ts';

interface FakeTextarea extends ClipboardTextarea {
  attributes: Map<string, string>;
  focused: boolean;
  selected: boolean;
  removed: boolean;
}

function fakeTextarea(): FakeTextarea {
  const textarea: FakeTextarea = {
    value: '',
    focused: false,
    selected: false,
    removed: false,
    attributes: new Map<string, string>(),
    style: { position: '', top: '', left: '', opacity: '' },
    setAttribute(name: string, value: string) {
      textarea.attributes.set(name, value);
    },
    focus() {
      textarea.focused = true;
    },
    select() {
      textarea.selected = true;
    },
    remove() {
      textarea.removed = true;
    },
  };
  return textarea;
}

function fakeDocument(options: { execResult?: boolean; throwExec?: boolean } = {}): {
  doc: TextareaDocument;
  textarea: FakeTextarea;
  appended: ClipboardTextarea[];
  commands: string[];
} {
  const textarea = fakeTextarea();
  const appended: ClipboardTextarea[] = [];
  const commands: string[] = [];
  const doc: TextareaDocument = {
    body: {
      appendChild(node) {
        appended.push(node);
      },
    },
    createElement(tagName) {
      expect(tagName).toBe('textarea');
      return textarea;
    },
    execCommand(command) {
      commands.push(command);
      if (options.throwExec === true) throw new Error('execCommand failed');
      return options.execResult ?? true;
    },
  };
  return { doc, textarea, appended, commands };
}

describe('copyTextWith', () => {
  it('uses the async clipboard when it succeeds and skips the fallback', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    const fallback = vi.fn<(text: string) => boolean>(() => true);

    await expect(copyTextWith('play.example:8211', { clipboard: { writeText }, fallback })).resolves.toBe(true);

    expect(writeText).toHaveBeenCalledWith('play.example:8211');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back when the async clipboard is missing', async () => {
    const fallback = vi.fn<(text: string) => boolean>(() => true);

    await expect(copyTextWith('play.example:8211', { fallback })).resolves.toBe(true);

    expect(fallback).toHaveBeenCalledWith('play.example:8211');
  });

  it('falls back when the async clipboard rejects', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error('clipboard unavailable')));
    const fallback = vi.fn<(text: string) => boolean>(() => false);

    await expect(copyTextWith('play.example:8211', { clipboard: { writeText }, fallback })).resolves.toBe(false);

    expect(writeText).toHaveBeenCalledWith('play.example:8211');
    expect(fallback).toHaveBeenCalledWith('play.example:8211');
  });
});

describe('copyViaTextarea', () => {
  it('copies through a hidden, readonly, selected textarea and removes it', () => {
    const { doc, textarea, appended, commands } = fakeDocument();

    expect(copyViaTextarea('play.example:8211', doc)).toBe(true);

    expect(appended).toEqual([textarea]);
    expect(textarea.value).toBe('play.example:8211');
    expect(textarea.attributes.get('readonly')).toBe('');
    expect(textarea.style).toEqual({ position: 'fixed', top: '0', left: '-9999px', opacity: '0' });
    expect(textarea.focused).toBe(true);
    expect(textarea.selected).toBe(true);
    expect(commands).toEqual(['copy']);
    expect(textarea.removed).toBe(true);
  });

  it('returns false and still removes the textarea when execCommand says no', () => {
    const { doc, textarea } = fakeDocument({ execResult: false });

    expect(copyViaTextarea('play.example:8211', doc)).toBe(false);
    expect(textarea.removed).toBe(true);
  });

  it('returns false and still removes the textarea when execCommand throws', () => {
    const { doc, textarea } = fakeDocument({ throwExec: true });

    expect(copyViaTextarea('play.example:8211', doc)).toBe(false);
    expect(textarea.removed).toBe(true);
  });

  it('returns false when there is no document', () => {
    expect(copyViaTextarea('play.example:8211', undefined)).toBe(false);
  });
});
