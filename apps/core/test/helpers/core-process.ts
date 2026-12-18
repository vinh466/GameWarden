// Starts Core as a real child process against real Docker with the fake-game local adapter, for the e2e suite.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AdapterManifest } from '@gamewarden/contracts';

import { createDockerClient, isNotFound } from '../../src/infra/docker/client.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const ADAPTERS_DIR = path.join(REPO_ROOT, 'adapters');
const DOCKER_SOCKET = process.env.DOCKER_SOCKET ?? '/var/run/docker.sock';
const CORE_LABEL = 'io.github.vinh466.gamewarden.core';
const CORE_ID_PATTERN = /^test-[a-z0-9]{8}$/;
const DATA_DIR_PREFIX = 'gw-test-e2e-';
const SETUP_TOKEN = /First-run setup token: ([A-Za-z0-9]+)/;

export const TEST_USERNAME = 'operator';
export const TEST_PASSWORD = 'correct-horse-battery-staple';

export interface ApiResult {
  status: number;
  body: unknown;
}

export interface StartCoreOptions {
  coreId?: string;
  dataDir?: string;
  port?: number;
  /** The local adapter's image tag (default `test`): a restart with another tag makes an image update available. */
  imageVersion?: string;
  /** The local adapter's readiness timeout in seconds (default: the manifest's). */
  readinessTimeoutSec?: number;
  /** Tests only: commands/schedules merged into the local fake-game adapter override. */
  localAdapter?: { commands?: AdapterManifest['commands']; schedules?: AdapterManifest['schedules'] };
  /** Use the repository's built-in fake-game adapter (the published `0.2.0` image) instead of the local override. */
  useBuiltinAdapter?: boolean;
  /** Tests only: shorten the restart announcement window in milliseconds. */
  announceWindowMs?: number;
  /** Tests only: shorten the wait for `/api/v1/health`. */
  healthTimeoutMs?: number;
  /** Tests only: observe the spawned pid (for failure-path assertions). */
  onSpawn?: (pid: number) => void;
  /** Return the first-run setup token instead of creating the test Operator, for a caller that runs setup itself. */
  skipSetup?: boolean;
}

export interface CoreProcess {
  coreId: string;
  dataDir: string;
  port: number;
  baseUrl: string;
  /** The session cookie; empty when `skipSetup` returned the setup token instead of signing in. */
  cookie: string;
  /** The first-run setup token when started with `skipSetup: true`; otherwise null. */
  setupToken: string | null;
  /** Raw request with the session cookie; non-GET requests carry the same origin and a JSON body. */
  request(method: string, path: string, body?: unknown): Promise<ApiResult>;
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  del<T>(path: string, body?: unknown): Promise<T>;
  /** SIGTERM, then fails unless the child exits by itself with code 0 within 15 s. */
  stop(): Promise<void>;
  /** Raw child output captured so far (stdout JSON logs; stderr diagnostics). */
  stdout(): string;
  stderr(): string;
  /** Kills a surviving child, removes containers and volumes labelled with this Core id, and the data folder. */
  cleanup(): Promise<void>;
}

type ExitInfo = { code: number | null; signal: NodeJS.Signals | null };

interface LiveChild {
  child: ChildProcess;
  pid: number;
  exit: Promise<ExitInfo>;
  exited: () => boolean;
}

const liveChildren = new Map<string, Set<LiveChild>>();

function registerLive(coreId: string, live: LiveChild): void {
  let set = liveChildren.get(coreId);
  if (!set) {
    set = new Set();
    liveChildren.set(coreId, set);
  }
  set.add(live);
}

function unregisterLive(coreId: string, live: LiveChild): void {
  const set = liveChildren.get(coreId);
  if (!set) return;
  set.delete(live);
  if (set.size === 0) liveChildren.delete(coreId);
}

async function waitExit(live: LiveChild, timeoutMs: number): Promise<boolean> {
  if (live.exited()) return true;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const result = await Promise.race([live.exit.then(() => true), timeout]);
  if (timer !== undefined) clearTimeout(timer);
  return result;
}

/** True only for a test data folder created under os.tmpdir() with the suite's prefix. */
export function isOwnedDataDir(dataDir: string): boolean {
  const root = path.resolve(tmpdir());
  const resolved = path.resolve(dataDir);
  const relative = path.relative(root, resolved);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return false;
  }
  return path.basename(resolved).startsWith(DATA_DIR_PREFIX);
}

function childEnv(values: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GW_') && value !== undefined) env[key] = value;
  }
  return { ...env, GW_LOG_LEVEL: 'info', ...values };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function until<T>(
  what: string,
  fn: () => Promise<T | undefined> | T | undefined,
  timeoutMs = 30_000,
  intervalMs = 200,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(intervalMs);
  }
}

/** Runs every cleanup, never stopping at the first error, and throws the collected errors together. */
export async function cleanupAll(processes: readonly CoreProcess[]): Promise<void> {
  // Two processes of one Core (core-restart) share a Core id and data folder: clean that id once.
  const byCore = new Map<string, CoreProcess>();
  for (const process of processes) byCore.set(process.coreId, process);
  const results = await Promise.allSettled([...byCore.values()].reverse().map((process) => process.cleanup()));
  const errors: unknown[] = [];
  for (const result of results) {
    if (result.status !== 'rejected') continue;
    const reason: unknown = result.reason;
    if (reason instanceof AggregateError) {
      for (const inner of reason.errors as unknown[]) errors.push(inner);
    } else {
      errors.push(reason);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, 'Core cleanup failed');
}

function coreIdOf(): string {
  return `test-${randomBytes(4).toString('hex')}`;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

/** A local adapter override (REQ-AD-002) pointing the fake game at the locally built test image. */
function writeLocalAdapter(dataDir: string, options: StartCoreOptions): void {
  const adaptersDir = path.join(dataDir, 'adapters');
  mkdirSync(adaptersDir, { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(ADAPTERS_DIR, 'fake-game', 'adapter.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  manifest.image = { repository: 'gamewarden-fake-game', version: options.imageVersion ?? 'test' };
  if (options.readinessTimeoutSec !== undefined) manifest.readiness = { timeoutSeconds: options.readinessTimeoutSec };
  if (options.localAdapter?.commands !== undefined) manifest.commands = options.localAdapter.commands;
  if (options.localAdapter?.schedules !== undefined) manifest.schedules = options.localAdapter.schedules;
  writeFileSync(path.join(adaptersDir, 'fake-game.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function cookieOf(response: Response): string {
  const header = response.headers.getSetCookie()[0] ?? response.headers.get('set-cookie');
  if (!header) throw new Error('the response did not set a session cookie');
  const value = header.split(';')[0];
  if (!value?.startsWith('gw_session=')) throw new Error(`unexpected session cookie: ${header}`);
  return value;
}

export async function startCore(options: StartCoreOptions = {}): Promise<CoreProcess> {
  const coreId = options.coreId ?? coreIdOf();
  if (!CORE_ID_PATTERN.test(coreId)) {
    throw new Error(`Core id "${coreId}" must match ${CORE_ID_PATTERN.source}`);
  }
  const dataDir = options.dataDir ?? mkdtempSync(path.join(tmpdir(), DATA_DIR_PREFIX));
  const port = options.port ?? (await freePort());
  const baseUrl = `http://127.0.0.1:${port}`;
  if (options.useBuiltinAdapter !== true) writeLocalAdapter(dataDir, options);

  const child: ChildProcess = spawn(process.execPath, ['apps/core/src/main.ts'], {
    cwd: REPO_ROOT,
    env: childEnv({
      GW_CORE_ID: coreId,
      GW_DATA_DIR: dataDir,
      GW_PORT: String(port),
      GW_BIND: '127.0.0.1',
      GW_ADAPTERS_DIR: ADAPTERS_DIR,
      GW_GAME_BIND: '127.0.0.1',
      GW_DOCKER_SOCKET: DOCKER_SOCKET,
      ...(options.announceWindowMs === undefined
        ? {}
        : { GW_TEST_ANNOUNCE_WINDOW_MS: String(options.announceWindowMs) }),
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  let errors = '';
  let exitInfo: ExitInfo | undefined;
  let spawnError: Error | undefined;
  let exitPromise: Promise<ExitInfo> | undefined;
  let live: LiveChild | undefined;

  const childExit = (): Promise<ExitInfo> => {
    if (exitPromise === undefined) {
      exitPromise = new Promise<ExitInfo>((resolve) => {
        child.once('exit', (code, signal) => {
          exitInfo = { code, signal };
          resolve(exitInfo);
        });
        child.once('error', (error) => {
          spawnError = error;
          exitInfo = { code: null, signal: null };
          resolve(exitInfo);
        });
      });
    }
    return exitPromise;
  };

  const diagnostics = (): string =>
    `\n--- stdout ---\n${output}\n--- stderr ---\n${errors}${spawnError ? `\n--- error ---\n${spawnError.message}` : ''}`;

  try {
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      errors += chunk;
    });
    const exitP = childExit();
    const current: LiveChild = {
      child,
      pid: child.pid ?? -1,
      exit: exitP,
      exited: () => exitInfo !== undefined,
    };
    live = current;
    registerLive(coreId, current);
    void exitP.then(() => unregisterLive(coreId, current));
    options.onSpawn?.(current.pid);

    const healthTimeoutMs = options.healthTimeoutMs ?? 20_000;
    const deadline = Date.now() + healthTimeoutMs;
    for (;;) {
      if (exitInfo !== undefined) {
        throw new Error(`Core ${coreId} exited before becoming healthy (code ${exitInfo.code})${diagnostics()}`);
      }
      try {
        const response = await fetch(`${baseUrl}/api/v1/health`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) {
          const body = (await response.json()) as { status?: unknown; coreId?: unknown };
          if (body.status === 'ok' && body.coreId === coreId) break;
        }
      } catch {
        // not listening yet
      }
      if (Date.now() >= deadline) throw new Error(`timed out waiting for Core ${coreId} health${diagnostics()}`);
      await sleep(100);
    }

    const operatorRequest = async (method: string, route: string, body?: unknown): Promise<Response> => {
      const headers: Record<string, string> = {};
      if (method !== 'GET' && method !== 'HEAD') {
        headers.origin = baseUrl;
        headers['content-type'] = 'application/json';
      }
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(body ?? {}) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(`${method} ${route} answered ${response.status}: ${await response.text()}`);
      }
      return response;
    };

    const status = (await (await operatorRequest('GET', '/api/v1/setup')).json()) as { needed?: unknown };
    let cookie = '';
    let setupToken: string | null = null;
    if (status.needed === true) {
      const tokenDeadline = Date.now() + 5000;
      let token: string | undefined;
      for (;;) {
        token = SETUP_TOKEN.exec(output)?.[1];
        if (token !== undefined) break;
        if (exitInfo !== undefined || Date.now() > tokenDeadline) {
          throw new Error(`the setup token was not logged by Core ${coreId}${diagnostics()}`);
        }
        await sleep(50);
      }
      if (token === undefined) throw new Error(`the setup token was not logged by Core ${coreId}${diagnostics()}`);
      if (options.skipSetup === true) {
        setupToken = token;
      } else {
        const setup = await operatorRequest('POST', '/api/v1/setup', {
          token,
          username: TEST_USERNAME,
          password: TEST_PASSWORD,
        });
        cookie = cookieOf(setup);
      }
    } else {
      const login = await operatorRequest('POST', '/api/v1/auth/login', {
        username: TEST_USERNAME,
        password: TEST_PASSWORD,
      });
      cookie = cookieOf(login);
    }

    const request = async (method: string, route: string, body?: unknown): Promise<ApiResult> => {
      const headers: Record<string, string> = cookie === '' ? {} : { cookie };
      if (method !== 'GET' && method !== 'HEAD') {
        headers.origin = baseUrl;
        headers['content-type'] = 'application/json';
      }
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify(body ?? {}) }),
      });
      const text = await response.text();
      let parsed: unknown;
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          parsed = text;
        }
      }
      return { status: response.status, body: parsed };
    };

    const expectOk = async <T>(method: string, route: string, body?: unknown): Promise<T> => {
      const result = await request(method, route, body);
      if (result.status < 200 || result.status >= 300) {
        const shown = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
        throw new Error(`${method} ${route} answered ${result.status}: ${shown}`);
      }
      return result.body as T;
    };

    return {
      coreId,
      dataDir,
      port,
      baseUrl,
      cookie,
      setupToken,
      request,
      get: <T>(route: string) => expectOk<T>('GET', route),
      post: <T>(route: string, body?: unknown) => expectOk<T>('POST', route, body),
      del: <T>(route: string, body?: unknown) => expectOk<T>('DELETE', route, body),
      stdout: () => output,
      stderr: () => errors,
      async stop() {
        if (exitInfo !== undefined) {
          if (exitInfo.code === 0 && exitInfo.signal === null) return;
          throw new Error(
            `Core ${coreId} exited with code ${exitInfo.code} signal ${exitInfo.signal} before SIGTERM${diagnostics()}`,
          );
        }
        child.kill('SIGTERM');
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), 15_000);
        });
        const result = await Promise.race([exitP, timeout]);
        if (timer !== undefined) clearTimeout(timer);
        if (result === 'timeout') {
          throw new Error(`Core ${coreId} did not exit within 15 s of SIGTERM${diagnostics()}`);
        }
        if (result.code !== 0 || result.signal !== null) {
          throw new Error(`Core ${coreId} exited with code ${result.code} signal ${result.signal}${diagnostics()}`);
        }
      },
      async cleanup() {
        const collected: unknown[] = [];
        const lives = [...(liveChildren.get(coreId) ?? [])];
        for (const entry of lives) {
          try {
            if (!entry.exited()) entry.child.kill('SIGKILL');
          } catch (error) {
            collected.push(error);
          }
        }
        const waits = await Promise.allSettled(lives.map((entry) => waitExit(entry, 5000)));
        for (const [index, result] of waits.entries()) {
          if (result.status === 'rejected') collected.push(result.reason);
          else if (!result.value) {
            collected.push(new Error(`Core ${coreId} child ${lives[index]?.pid ?? -1} did not exit within 5 s`));
          }
        }

        const docker = createDockerClient({ socketPath: DOCKER_SOCKET });
        try {
          const containers = await docker.listContainers({ all: true, labels: { [CORE_LABEL]: coreId } });
          const results = await Promise.allSettled(
            containers.map((container) => docker.removeContainer(container.Id, { force: true })),
          );
          for (const result of results) {
            if (result.status === 'rejected' && !isNotFound(result.reason)) collected.push(result.reason);
          }
        } catch (error) {
          collected.push(error);
        }
        try {
          const volumes = await docker.listVolumes({ [CORE_LABEL]: coreId });
          const results = await Promise.allSettled(volumes.map((volume) => docker.removeVolume(volume.name)));
          for (const result of results) {
            if (result.status === 'rejected' && !isNotFound(result.reason)) collected.push(result.reason);
          }
        } catch (error) {
          collected.push(error);
        }

        if (isOwnedDataDir(dataDir)) {
          try {
            rmSync(dataDir, { recursive: true, force: true });
          } catch (error) {
            collected.push(error);
          }
        }
        if (collected.length > 0) throw new AggregateError(collected, `cleanup failed for Core ${coreId}`);
      },
    };
  } catch (error) {
    if (live !== undefined) {
      if (!live.exited()) child.kill('SIGKILL');
      await waitExit(live, 5000);
    } else if (exitInfo === undefined) {
      child.kill('SIGKILL');
    }
    throw error;
  }
}
