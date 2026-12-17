import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerSecret } from '../../shared/redact.ts';
import { createDockerClient, DockerError } from './client.ts';

// A fake Engine on a temporary unix socket: no Docker needed.
let dir: string;
let server: http.Server;
let handler: http.RequestListener;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gw-client-'));
  server = http.createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve) => server.listen(join(dir, 'docker.sock'), resolve));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

const client = () => createDockerClient({ socketPath: join(dir, 'docker.sock') });

describe('pullImage', () => {
  it('reports progress and ends at 100', async () => {
    handler = (req, res) => {
      expect(req.url).toBe('/v1.47/images/create?fromImage=repo%2Fimg&tag=1.0');
      res.write('{"status":"Downloading","id":"a","progressDetail":{"current":50,"total":100}}\n');
      res.end('{"status":"Download complete","id":"a","progressDetail":{}}\n');
    };
    const seen: number[] = [];
    await client().pullImage('repo/img:1.0', (p) => seen.push(p));
    expect(seen).toEqual([50, 100, 100]);
  });

  it('reports 100 when every layer already exists', async () => {
    handler = (_req, res) => {
      res.end('{"status":"Already exists","id":"a","progressDetail":{}}\n');
    };
    const seen: number[] = [];
    await client().pullImage('img', (p) => seen.push(p));
    expect(seen.at(-1)).toBe(100);
  });

  it('an error line throws DockerError', async () => {
    handler = (_req, res) => {
      res.end('{"status":"Pulling"}\n{"error":"pull access denied","errorDetail":{"message":"pull access denied"}}\n');
    };
    const error = await client()
      .pullImage('img:x', () => undefined)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DockerError);
    expect((error as DockerError).message).toBe('pull access denied');
  });

  it('abort stops the pull', async () => {
    handler = (_req, res) => {
      res.write('{"status":"Pulling fs layer","id":"a"}\n');
    };
    const controller = new AbortController();
    const pending = client().pullImage('img:x', () => controller.abort(), controller.signal);
    await expect(pending).rejects.toThrow();
  });
});

describe('errors and parsing', () => {
  it('a non-2xx answer throws DockerError with the JSON message', async () => {
    handler = (_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"message":"No such container: x"}');
    };
    const error = await client()
      .inspectContainer('x')
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 404, message: 'No such container: x' });
  });

  it('redacts a registered secret quoted in a Docker error message', async () => {
    const secret = 'docker-env-secret-4b7e';
    registerSecret(secret);
    handler = (_req, res) => {
      res
        .writeHead(400, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ message: `bad env: FAKE_ADMIN_PASSWORD=${secret}` }));
    };
    const error = await client()
      .createContainer('x', { Image: 'x' })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400 });
    expect((error as Error).message).toContain('••••');
    expect((error as Error).message).not.toContain(secret);
  });

  it('a malformed inspect answer is rejected by the schema', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"Id":1}');
    };
    await expect(client().inspectContainer('x')).rejects.toThrow();
  });

  it('waitContainer can be aborted', async () => {
    handler = () => undefined;
    const controller = new AbortController();
    const pending = client().waitContainer('x', controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(pending).rejects.toThrow();
  });

  it('inspectContainerFull URL-encodes the id, masks every Config.Env value and masks non-Core labels', async () => {
    handler = (req, res) => {
      expect(req.url).toBe('/v1.47/containers/gw-core-a%2Fweird/json');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          Id: 'c1',
          Name: '/gw-core-a-weird',
          Config: {
            Image: 'img',
            Labels: {
              'io.github.vinh466.gamewarden.core': 'core-a',
              'io.github.vinh466.gamewarden.instance': 'weird',
              'io.github.vinh466.gamewarden.managed': 'true',
              'io.github.vinh466.gamewarden.spec-hash': 'spec-hash-fnv-value',
              'com.example.other': 'other-label-value',
            },
            Env: ['FAKE_WORLD=world', 'NO_EQUALS', 'FAKE_ADMIN_PASSWORD=super-secret'],
          },
          State: { Status: 'running' },
        }),
      );
    };

    const inspect = await client().inspectContainerFull('gw-core-a/weird');
    const config = inspect.Config as { Env?: unknown; Labels?: unknown };
    expect(config.Env).toEqual(['FAKE_WORLD=••••', 'NO_EQUALS=••••', 'FAKE_ADMIN_PASSWORD=••••']);
    expect(config.Labels).toEqual({
      'io.github.vinh466.gamewarden.core': 'core-a',
      'io.github.vinh466.gamewarden.instance': 'weird',
      'io.github.vinh466.gamewarden.managed': 'true',
      'io.github.vinh466.gamewarden.spec-hash': '••••',
      'com.example.other': '••••',
    });
    expect(JSON.stringify(inspect)).not.toContain('world');
    expect(JSON.stringify(inspect)).not.toContain('super-secret');
    expect(JSON.stringify(inspect)).not.toContain('spec-hash-fnv-value');
    expect(JSON.stringify(inspect)).not.toContain('other-label-value');
  });

  it('inspectContainerFull rejects a non-object answer', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('[]');
    };
    await expect(client().inspectContainerFull('x')).rejects.toThrow();
  });
});
