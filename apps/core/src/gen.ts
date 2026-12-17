import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AdapterManifestSchema } from '@gamewarden/contracts';
import { z } from 'zod';

import { buildServer } from './api/server.ts';
import { loadConfig } from './config.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OPENAPI_OUTPUT = resolve(ROOT, 'packages/contracts/generated/openapi.json');
const ADAPTER_SCHEMA_OUTPUT = resolve(ROOT, 'packages/contracts/generated/adapter.schema.json');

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

async function generateOpenApi(): Promise<string> {
  const app = buildServer({ config: loadConfig({}), allowUnconfigured: true });
  await app.ready();
  const document = app.swagger();
  await app.close();
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`;
}

function generateAdapterSchema(): string {
  return `${JSON.stringify(sortKeys(z.toJSONSchema(AdapterManifestSchema)), null, 2)}\n`;
}

const outputs = [
  { path: OPENAPI_OUTPUT, text: await generateOpenApi() },
  { path: ADAPTER_SCHEMA_OUTPUT, text: generateAdapterSchema() },
];

if (process.argv.includes('--check')) {
  let stale = false;
  for (const output of outputs) {
    let current: string | undefined;
    try {
      current = readFileSync(output.path, 'utf8');
    } catch {
      current = undefined;
    }
    if (current !== output.text) {
      console.error(`${output.path} is out of date; run pnpm gen`);
      stale = true;
    }
  }
  if (stale) {
    process.exit(1);
  }
} else {
  for (const output of outputs) {
    mkdirSync(dirname(output.path), { recursive: true });
    writeFileSync(output.path, output.text);
  }
}
