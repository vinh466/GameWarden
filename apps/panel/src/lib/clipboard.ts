export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export interface CopyEnvironment {
  clipboard?: ClipboardLike;
  fallback(text: string): boolean;
}

export interface ClipboardTextarea {
  value: string;
  style: Pick<CSSStyleDeclaration, 'position' | 'top' | 'left' | 'opacity'>;
  setAttribute(name: string, value: string): void;
  focus(): void;
  select(): void;
  remove(): void;
}

export interface TextareaDocument {
  body: { appendChild(node: ClipboardTextarea): unknown };
  createElement(tagName: 'textarea'): ClipboardTextarea;
  execCommand(command: 'copy'): boolean;
}

/** Tries the async clipboard, then the fallback when it is missing or refuses. */
export async function copyTextWith(text: string, env: CopyEnvironment): Promise<boolean> {
  if (env.clipboard !== undefined) {
    try {
      await env.clipboard.writeText(text);
      return true;
    } catch {
      // Over plain HTTP, or without permission, fall through to the textarea.
    }
  }
  return env.fallback(text);
}

/** Copies through a hidden textarea with `document.execCommand('copy')` (works over plain HTTP). */
export function copyViaTextarea(text: string, doc: TextareaDocument | undefined): boolean {
  if (doc === undefined) return false;
  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  doc.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

function browserDocument(): TextareaDocument | undefined {
  if (typeof document === 'undefined') return undefined;
  // The DOM's Document has the same runtime shape; its appendChild signature is stricter than our fakeable slice.
  return document as unknown as TextareaDocument;
}

/** Copies text to the clipboard: async clipboard when available, otherwise a hidden textarea. */
export async function copyText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  const env: CopyEnvironment =
    clipboard === undefined
      ? { fallback: (value) => copyViaTextarea(value, browserDocument()) }
      : {
          clipboard,
          fallback: (value) => copyViaTextarea(value, browserDocument()),
        };
  return copyTextWith(text, env);
}
