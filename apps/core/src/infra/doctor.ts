// Host doctor: checks the machine settings that keep worlds safe on a reboot (S4 note, REQ-OPS-006).
import { readFile, readdir, statfs as fsStatfs } from 'node:fs/promises';
import { join } from 'node:path';

import type { AdapterManifest } from '@gamewarden/contracts';

import type { Check, CheckStatus, Clock, Doctor } from '../app/ports.ts';
import { coreIdMismatchMessage } from './core-id-guard.ts';
import { listOwnedResources } from './docker/owned.ts';
import type { DockerClient } from './docker/types.ts';

export const CORE_LABEL = 'io.github.vinh466.gamewarden.core';
export const DOCKER_API_MIN = '1.47';
export const STOP_TIMEOUT_MARGIN_SEC = 30;
export const DOCKER_DROPIN_DIR = '/host/docker.service.d';
export const STOP_TIMEOUT_FIX = 'install the drop-in from images/palworld/extras/systemd/docker-timeout.conf';
export const LIVE_RESTORE_FIX = 'set "live-restore": false in /etc/docker/daemon.json, restart Docker';
export const DOCKER_SOCKET_FIX = 'add the docker group id as DOCKER_GID';
export const DOCKER_TIMEOUT_MS = 5_000;
export const DOCKER_TIMEOUT_DETAIL = 'Docker did not answer in 5 s';

const MIN_MEMORY_BYTES = 2 * 1024 ** 3;
const MIN_DISK_BYTES = 5 * 1024 ** 3;
const DEFAULT_SYSTEMD_TIMEOUT_SEC = 90;

export type DoctorDocker = Pick<DockerClient, 'ping' | 'version' | 'info' | 'listContainers' | 'listVolumes'>;

export type DockerDropins = { kind: 'missing' } | { kind: 'files'; files: Array<{ name: string; text: string }> };

export interface DoctorDeps {
  docker: DoctorDocker;
  clock: Clock;
  coreId: string;
  dataDir: string;
  /** The largest adapter stop timeout in use, in seconds. */
  maxStopTimeoutSec: number;
  /** Instance ids in the database; without it `orphan-resources` reports `warn` (unknown). */
  instanceIds?: () => Promise<string[]>;
  /** The Core id stored in the data folder's database (first start); a different `coreId` fails `core-id`. */
  storedCoreId?: () => Promise<string | undefined>;
  readMeminfo: () => Promise<string>;
  readDockerDropins: () => Promise<DockerDropins>;
  statfs: (path: string) => Promise<{ bavail: number; bsize: number }>;
}

class DockerTimeoutError extends Error {
  constructor() {
    super(DOCKER_TIMEOUT_DETAIL);
    this.name = 'DockerTimeoutError';
  }
}

function check(id: string, status: CheckStatus, detail: string, fix?: string): Check {
  return fix === undefined ? { id, status, detail } : { id, status, detail, fix };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The M2-03 client's ping/version/info/listContainers take no `signal`, so bound each doctor call with a timer on the
 * Clock port instead. The timer is cleared as soon as the call settles.
 */
function withDockerTimeout<T>(clock: Clock, promise: Promise<T>): Promise<T> {
  let cancel: () => void = () => undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    cancel = clock.setTimer(new Date(clock.now().getTime() + DOCKER_TIMEOUT_MS), () => {
      reject(new DockerTimeoutError());
    });
  });
  return Promise.race([promise, timeout]).finally(() => {
    cancel();
  });
}

const UNIT_SECONDS: Record<string, number> = {
  us: 1e-6,
  usec: 1e-6,
  µs: 1e-6,
  ms: 1e-3,
  msec: 1e-3,
  s: 1,
  sec: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hour: 3600,
  hours: 3600,
  d: 86400,
  day: 86400,
  days: 86400,
  w: 604800,
  week: 604800,
  weeks: 604800,
};

/**
 * Parses a systemd time span (`180`, `180s`, `3min`, `2min 30s`, `infinity`) to seconds; `null` when invalid.
 * A bare number means seconds, as in systemd.time(7).
 */
export function parseTimeoutStopSec(value: string): number | null {
  const text = value.trim().toLowerCase();
  if (text === '') return null;
  if (text === 'infinity') return Number.POSITIVE_INFINITY;
  let total = 0;
  for (const part of text.split(/\s+/)) {
    const match = /^(\d+(?:\.\d+)?)([a-zµ]*)$/.exec(part);
    if (!match) return null;
    const amount = Number(match[1]);
    const unit = match[2] === '' ? 's' : (match[2] ?? '');
    const multiplier = UNIT_SECONDS[unit];
    if (multiplier === undefined || !Number.isFinite(amount)) return null;
    total += amount * multiplier;
  }
  return total;
}

/** The last `TimeoutStopSec=` value in a drop-in file, or `null` when the file does not set it. */
export function extractTimeoutStopSec(text: string): string | null {
  let value: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const match = /^TimeoutStopSec\s*=\s*(.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) value = match[1];
  }
  return value;
}

/** `MemAvailable` from `/proc/meminfo`, in KiB; `null` when the line is missing. */
export function parseMemAvailableKb(meminfo: string): number | null {
  const match = /^MemAvailable:\s+(\d+)\s+kB\s*$/m.exec(meminfo);
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

export function maxAdapterStopTimeout(adapters: ReadonlyMap<string, AdapterManifest>): number {
  let max = 0;
  for (const adapter of adapters.values()) {
    if (adapter.stop.timeoutSeconds > max) max = adapter.stop.timeoutSeconds;
  }
  return max;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function apiAtLeast(version: string, minimum: string): boolean {
  const parse = (text: string): [number, number] | null => {
    const match = /^(\d+)\.(\d+)/.exec(text);
    return match ? [Number(match[1]), Number(match[2])] : null;
  };
  const actual = parse(version);
  const wanted = parse(minimum);
  if (!actual || !wanted) return false;
  return actual[0] > wanted[0] || (actual[0] === wanted[0] && actual[1] >= wanted[1]);
}

async function checkDockerApi(deps: DoctorDeps): Promise<Check> {
  try {
    const version = await withDockerTimeout(deps.clock, deps.docker.version());
    if (apiAtLeast(version.ApiVersion, DOCKER_API_MIN)) {
      return check('docker-api', 'ok', `Docker Engine API ${version.ApiVersion}`);
    }
    return check('docker-api', 'fail', `Docker Engine too old: ${version.ApiVersion}`);
  } catch (error) {
    if (error instanceof DockerTimeoutError) return check('docker-api', 'fail', DOCKER_TIMEOUT_DETAIL);
    return check('docker-api', 'fail', `cannot read Docker API version: ${errorMessage(error)}`);
  }
}

async function checkDockerSocket(deps: DoctorDeps): Promise<Check> {
  try {
    await withDockerTimeout(deps.clock, deps.docker.ping());
    return check('docker-socket', 'ok', 'ping ok');
  } catch (error) {
    if (error instanceof DockerTimeoutError) {
      return check('docker-socket', 'fail', DOCKER_TIMEOUT_DETAIL, DOCKER_SOCKET_FIX);
    }
    return check('docker-socket', 'fail', errorMessage(error), DOCKER_SOCKET_FIX);
  }
}

async function checkLiveRestore(deps: DoctorDeps): Promise<Check> {
  try {
    const info = await withDockerTimeout(deps.clock, deps.docker.info());
    if (!info.LiveRestoreEnabled) return check('live-restore', 'ok', 'live-restore is off');
    return check('live-restore', 'fail', 'live-restore is on', LIVE_RESTORE_FIX);
  } catch (error) {
    if (error instanceof DockerTimeoutError) return check('live-restore', 'fail', DOCKER_TIMEOUT_DETAIL);
    return check('live-restore', 'fail', `cannot read Docker info: ${errorMessage(error)}`);
  }
}

async function checkDockerStopTimeout(deps: DoctorDeps): Promise<Check> {
  const required = deps.maxStopTimeoutSec + STOP_TIMEOUT_MARGIN_SEC;
  let dropins: DockerDropins;
  try {
    dropins = await deps.readDockerDropins();
  } catch (error) {
    return check('docker-stop-timeout', 'warn', `unknown: cannot read ${DOCKER_DROPIN_DIR}: ${errorMessage(error)}`);
  }
  if (dropins.kind === 'missing') {
    return check('docker-stop-timeout', 'warn', `unknown: ${DOCKER_DROPIN_DIR} is missing`);
  }

  let raw: string | null = null;
  for (const file of [...dropins.files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const value = extractTimeoutStopSec(file.text);
    if (value !== null) raw = value;
  }

  let seconds: number;
  let source: string;
  if (raw === null) {
    seconds = DEFAULT_SYSTEMD_TIMEOUT_SEC;
    source = `systemd default ${DEFAULT_SYSTEMD_TIMEOUT_SEC}s`;
  } else {
    const parsed = parseTimeoutStopSec(raw);
    if (parsed === null) {
      return check('docker-stop-timeout', 'warn', `unknown: invalid TimeoutStopSec "${raw}"`);
    }
    seconds = parsed;
    source = `TimeoutStopSec=${raw}`;
  }

  const shown = Number.isFinite(seconds) ? `${seconds}s` : 'infinity';
  if (seconds >= required) {
    return check('docker-stop-timeout', 'ok', `${source} (${shown}) meets ${required}s requirement`);
  }
  return check(
    'docker-stop-timeout',
    'fail',
    `${source} (${shown}) is below ${required}s (longest stop timeout ${deps.maxStopTimeoutSec}s + ${STOP_TIMEOUT_MARGIN_SEC}s)`,
    STOP_TIMEOUT_FIX,
  );
}

async function checkMemory(deps: DoctorDeps): Promise<Check> {
  try {
    const kb = parseMemAvailableKb(await deps.readMeminfo());
    if (kb === null) return check('memory', 'warn', 'unknown: MemAvailable is missing from /proc/meminfo');
    const bytes = kb * 1024;
    const amount = formatGiB(bytes);
    if (bytes >= MIN_MEMORY_BYTES) return check('memory', 'ok', `${amount} available`);
    return check('memory', 'warn', `${amount} available, need at least ${formatGiB(MIN_MEMORY_BYTES)}`);
  } catch (error) {
    return check('memory', 'warn', `unknown: cannot read /proc/meminfo: ${errorMessage(error)}`);
  }
}

async function checkDisk(deps: DoctorDeps): Promise<Check> {
  try {
    const stats = await deps.statfs(deps.dataDir);
    const bytes = Number(stats.bavail) * Number(stats.bsize);
    const amount = formatGiB(bytes);
    if (bytes >= MIN_DISK_BYTES) return check('disk', 'ok', `${amount} free at ${deps.dataDir}`);
    return check('disk', 'warn', `${amount} free at ${deps.dataDir}, need at least ${formatGiB(MIN_DISK_BYTES)}`);
  } catch (error) {
    return check('disk', 'warn', `unknown: cannot stat ${deps.dataDir}: ${errorMessage(error)}`);
  }
}

function stripSlash(name: string): string {
  return name.startsWith('/') ? name.slice(1) : name;
}

/** The Core id stored in the data folder must equal `GW_CORE_ID`; otherwise the folder belongs to another Core. */
async function checkStoredCoreId(deps: DoctorDeps): Promise<Check | null> {
  try {
    const stored = await deps.storedCoreId?.();
    if (stored === undefined || stored === deps.coreId) return null;
    return check(
      'core-id',
      'fail',
      coreIdMismatchMessage(stored, deps.coreId, deps.dataDir),
      'set GW_CORE_ID to the stored id, or use another GW_DATA_DIR',
    );
  } catch (error) {
    return check('core-id', 'fail', `cannot read the stored Core id: ${errorMessage(error)}`);
  }
}

async function checkCoreId(deps: DoctorDeps): Promise<Check> {
  // Start the Docker call first: its timeout timer must exist before the fake clock moves in tests.
  const labels = checkCoreLabels(deps);
  return (await checkStoredCoreId(deps)) ?? (await labels);
}

async function checkCoreLabels(deps: DoctorDeps): Promise<Check> {
  try {
    const containers = await withDockerTimeout(
      deps.clock,
      deps.docker.listContainers({
        all: true,
        labels: { [CORE_LABEL]: deps.coreId },
      }),
    );
    const prefix = `gw-${deps.coreId}-`;
    const conflicts = containers.filter(
      (container) => !container.Names.some((name) => stripSlash(name).startsWith(prefix)),
    );
    if (conflicts.length === 0) {
      return check('core-id', 'ok', `no container labelled core ${deps.coreId} has another name`);
    }
    const names = conflicts
      .map((container) => {
        const own = container.Names.map(stripSlash).join(', ');
        return own === '' ? container.Id : own;
      })
      .join(', ');
    return check(
      'core-id',
      'warn',
      `container ${names} has core label ${deps.coreId} but is not named ${prefix}*: two Cores may share an id`,
    );
  } catch (error) {
    if (error instanceof DockerTimeoutError) return check('core-id', 'fail', DOCKER_TIMEOUT_DETAIL);
    return check('core-id', 'fail', `cannot list containers: ${errorMessage(error)}`);
  }
}

/** Containers and volumes labelled with this Core id and an instance id that has no database row (REQ-OPS-007). */
async function checkOrphanResources(deps: DoctorDeps): Promise<Check> {
  if (!deps.instanceIds) return check('orphan-resources', 'warn', 'unknown: the instance list is not available');
  try {
    const listing = withDockerTimeout(deps.clock, listOwnedResources(deps.docker, deps.coreId));
    const [ids, resources] = await Promise.all([deps.instanceIds(), listing]);
    const known = new Set(ids);
    const orphans = resources.filter((resource) => !known.has(resource.instanceId));
    if (orphans.length === 0)
      return check('orphan-resources', 'ok', `every resource of core ${deps.coreId} has an instance`);
    const names = orphans.map((resource) => `${resource.kind} ${resource.name}`).join(', ');
    return check(
      'orphan-resources',
      'fail',
      `${names} ${orphans.length === 1 ? 'carries' : 'carry'} core ${deps.coreId} but no instance row exists: creating an instance of that name is refused`,
      `usually left by a delete without purge: remove with ${orphans
        .map((resource) =>
          resource.kind === 'volume' ? `docker volume rm ${resource.name}` : `docker rm ${resource.name}`,
        )
        .join(' and ')}, or restore the database that owned them`,
    );
  } catch (error) {
    if (error instanceof DockerTimeoutError) return check('orphan-resources', 'fail', DOCKER_TIMEOUT_DETAIL);
    return check('orphan-resources', 'fail', `cannot list resources: ${errorMessage(error)}`);
  }
}

/** Runs every host check; each row reports its own error rather than rejecting. */
export async function runDoctor(deps: DoctorDeps): Promise<Check[]> {
  const [dockerApi, dockerSocket, liveRestore, stopTimeout, memory, disk, coreId, orphans] = await Promise.all([
    checkDockerApi(deps),
    checkDockerSocket(deps),
    checkLiveRestore(deps),
    checkDockerStopTimeout(deps),
    checkMemory(deps),
    checkDisk(deps),
    checkCoreId(deps),
    checkOrphanResources(deps),
  ]);
  return [dockerApi, dockerSocket, liveRestore, stopTimeout, memory, disk, coreId, orphans];
}

/** The `Doctor` port: callers (debug API, MCP) invoke the same checks as Core start and `gw doctor`. */
export function createDoctor(deps: DoctorDeps): Doctor {
  return { run: () => runDoctor(deps) };
}

async function readDockerDropinFiles(dir: string): Promise<DockerDropins> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.conf')).sort();
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { kind: 'missing' };
    }
    throw error;
  }
  const files: Array<{ name: string; text: string }> = [];
  for (const name of names) {
    files.push({ name, text: await readFile(join(dir, name), 'utf8') });
  }
  return { kind: 'files', files };
}

/** Real host reads, injected as small functions so tests never touch `/proc`, `/host` or `fs.statfs`. */
export const systemHostInputs: Pick<DoctorDeps, 'readMeminfo' | 'readDockerDropins' | 'statfs'> = {
  readMeminfo: () => readFile('/proc/meminfo', 'utf8'),
  readDockerDropins: () => readDockerDropinFiles(DOCKER_DROPIN_DIR),
  statfs: async (dir) => {
    const stats = await fsStatfs(dir);
    return { bavail: Number(stats.bavail), bsize: Number(stats.bsize) };
  },
};
