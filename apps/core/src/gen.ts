import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildServer } from './api/server.ts';
import { loadConfig } from './config.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUTPUT = resolve(ROOT, 'packages/contracts/generated/openapi.json');

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeys(item));
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = sortKeys(source[key]);
    }
    return sorted;
  }
  return value;
}

async function generate(): Promise<string> {
  const app = buildServer({ config: loadConfig({}) });
  await app.ready();
  const document = app.swagger();
  await app.close();
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`;
}

const text = await generate();

if (process.argv.includes('--check')) {
  let current: string | undefined;
  try {
    current = readFileSync(OUTPUT, 'utf8');
  } catch {
    current = undefined;
  }
  if (current !== text) {
    console.error(`${OUTPUT} is out of date; run pnpm gen`);
    process.exit(1);
  }
} else {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, text);
}
