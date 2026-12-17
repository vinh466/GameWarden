import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { AdapterManifestSchema, type AdapterManifest } from '@gamewarden/contracts';

export type AdapterSource = 'builtin' | 'local';

export type LoadedAdapter = AdapterManifest & {
  source: AdapterSource;
  file: string;
};

export interface AdapterIssue {
  path: string;
  message: string;
}

export interface AdapterError {
  file: string;
  id?: string;
  issues: AdapterIssue[];
}

export interface LoadAdaptersOptions {
  builtinDir: string;
  localDir: string;
}

export interface LoadAdaptersResult {
  adapters: Map<string, LoadedAdapter>;
  errors: AdapterError[];
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'ENOENT'
  );
}

async function listEntries(dir: string): Promise<Dirent[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }
}

async function readJson(file: string): Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'cannot read file' };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'invalid JSON' };
  }
}

function idFromRaw(raw: unknown): string | undefined {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && 'id' in raw) {
    const id = (raw as { id?: unknown }).id;
    if (typeof id === 'string') {
      return id;
    }
  }
  return undefined;
}

function pushError(errors: AdapterError[], file: string, id: string | undefined, issues: AdapterIssue[]): void {
  const error: AdapterError = { file, issues };
  if (id !== undefined) {
    error.id = id;
  }
  errors.push(error);
}

async function loadOne(
  file: string,
  expectedId: string,
  source: AdapterSource,
  adapters: Map<string, LoadedAdapter>,
  errors: AdapterError[],
): Promise<void> {
  const json = await readJson(file);
  if (!json.ok) {
    pushError(errors, file, undefined, [{ path: '', message: json.message }]);
    return;
  }

  const rawId = idFromRaw(json.value);
  const parsed = AdapterManifestSchema.safeParse(json.value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    }));
    pushError(errors, file, rawId, issues);
    return;
  }

  if (parsed.data.id !== expectedId) {
    pushError(errors, file, parsed.data.id, [
      {
        path: 'id',
        message: `adapter id "${parsed.data.id}" does not match "${expectedId}"`,
      },
    ]);
    return;
  }

  adapters.set(parsed.data.id, { ...parsed.data, source, file });
}

export async function loadAdapters({ builtinDir, localDir }: LoadAdaptersOptions): Promise<LoadAdaptersResult> {
  const adapters = new Map<string, LoadedAdapter>();
  const errors: AdapterError[] = [];

  for (const entry of await listEntries(builtinDir)) {
    if (!entry.isDirectory()) {
      continue;
    }
    const file = join(builtinDir, entry.name, 'adapter.json');
    await loadOne(file, entry.name, 'builtin', adapters, errors);
  }

  let localEntries: Dirent[] = [];
  try {
    localEntries = await listEntries(localDir);
  } catch (error) {
    pushError(errors, localDir, undefined, [
      {
        path: '',
        message: error instanceof Error ? error.message : 'cannot read adapter directory',
      },
    ]);
  }

  for (const entry of localEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue;
    }
    const id = entry.name.slice(0, -'.json'.length);
    const file = join(localDir, entry.name);
    await loadOne(file, id, 'local', adapters, errors);
  }

  return { adapters, errors };
}
