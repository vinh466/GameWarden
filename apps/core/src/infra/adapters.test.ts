import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { loadAdapters } from './adapters.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gw-test-adapters-'));
  tempDirs.push(dir);
  return dir;
}

function manifest(id: string, name = id, protocol = 'udp'): Record<string, unknown> {
  return {
    schemaVersion: 2,
    id,
    name,
    supportLevel: 'L1',
    image: { repository: `example/${id}`, version: '1.0.0' },
    ports: [{ name: 'game', container: 8211, protocol, default: 8211, publish: true }],
    volumes: [{ name: 'data', mountPath: '/data', purpose: 'data' }],
    settings: [],
    secrets: [],
    stop: { timeoutSeconds: 10 },
    readiness: { timeoutSeconds: 60 },
    console: { stdin: false },
  };
}

async function writeAdapter(dir: string, relativePath: string, value: unknown): Promise<string> {
  const file = join(dir, relativePath);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
}

describe('loadAdapters', () => {
  it('loads a built-in adapter with source builtin', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    const file = await writeAdapter(builtinDir, 'fake-game/adapter.json', manifest('fake-game', 'Fake game'));

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toEqual([]);
    expect(adapters.get('fake-game')).toMatchObject({ id: 'fake-game', source: 'builtin', file });
  });

  it('lets a valid local adapter override a built-in with source local', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'palworld/adapter.json', manifest('palworld', 'Built-in'));
    const localFile = await writeAdapter(localDir, 'palworld.json', manifest('palworld', 'Local override'));

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toEqual([]);
    expect(adapters.get('palworld')).toMatchObject({
      id: 'palworld',
      name: 'Local override',
      source: 'local',
      file: localFile,
    });
  });

  it('reports an invalid local adapter and keeps the built-in', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'palworld/adapter.json', manifest('palworld', 'Built-in'));
    const localFile = await writeAdapter(localDir, 'palworld.json', manifest('palworld', 'Broken', 'sctp'));

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      file: localFile,
      id: 'palworld',
      source: 'local',
      issues: [{ path: 'ports.0.protocol' }],
    });
    expect(adapters.get('palworld')).toMatchObject({ name: 'Built-in', source: 'builtin' });
  });

  it('reports a local file whose name differs from its id as an error with the expected id', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'palworld/adapter.json', manifest('palworld', 'Built-in'));
    const localFile = await writeAdapter(localDir, 'palworld.json', manifest('other-game', 'Other'));

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      file: localFile,
      id: 'palworld',
      source: 'local',
      declaredId: 'other-game',
    });
    expect(errors[0]?.issues.length).toBeGreaterThan(0);
    expect(adapters.get('palworld')).toMatchObject({ source: 'builtin' });
    expect(adapters.has('other-game')).toBe(false);
  });

  it('carries source and expected folder/filename ids for broken built-ins and local files', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'alpha/adapter.json', '{ not json');
    const betaFile = await writeAdapter(builtinDir, 'beta/adapter.json', manifest('beta', 'Beta', 'sctp'));
    const localFile = await writeAdapter(localDir, 'gamma.json', '{ not json');

    const { errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toHaveLength(3);
    expect(errors.find((error) => error.id === 'alpha')).toMatchObject({
      source: 'builtin',
      file: join(builtinDir, 'alpha', 'adapter.json'),
    });
    expect(errors.find((error) => error.id === 'beta')).toMatchObject({
      source: 'builtin',
      file: betaFile,
      issues: [{ path: 'ports.0.protocol' }],
    });
    expect(errors.find((error) => error.id === 'gamma')).toMatchObject({
      source: 'local',
      file: localFile,
    });
  });

  it('reports a JSON syntax error as one issue with path empty', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'palworld/adapter.json', manifest('palworld', 'Built-in'));
    const localFile = await writeAdapter(localDir, 'palworld.json', '{ not json');

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe(localFile);
    expect(errors[0]?.issues).toHaveLength(1);
    expect(errors[0]?.issues[0]?.path).toBe('');
    expect(adapters.get('palworld')).toMatchObject({ source: 'builtin' });
  });

  it('returns built-ins when the local directory does not exist', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'missing');
    await writeAdapter(builtinDir, 'fake-game/adapter.json', manifest('fake-game'));

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toEqual([]);
    expect(adapters.get('fake-game')).toMatchObject({ source: 'builtin' });
  });

  it('reports a non-directory local directory as one error and still loads built-ins', async () => {
    const root = await tempDir();
    const builtinDir = join(root, 'builtin');
    const localDir = join(root, 'local');
    await writeAdapter(builtinDir, 'fake-game/adapter.json', manifest('fake-game'));
    await writeFile(localDir, 'not a directory');

    const { adapters, errors } = await loadAdapters({ builtinDir, localDir });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      file: localDir,
      issues: [{ path: '' }],
    });
    expect(adapters.get('fake-game')).toMatchObject({ source: 'builtin' });
  });
});
