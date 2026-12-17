// Ports that `app` defines and `infra` implements (architecture overview, NodeRuntime).
import type { ContainerInfo, ContainerSpec, Desired, JobKind, State } from '../domain/types.ts';

export type LogLine = { at: string; stream: 'stdout' | 'stderr'; text: string };

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export interface Clock {
  now(): Date;
  setTimer(at: Date, fn: () => void): () => void;
}

export interface RuntimeInstance {
  instanceId: string;
  containerId: string;
  image: string;
  info: ContainerInfo;
}

/** A container or volume labelled with this Core's id and an instance id (the row may be gone). */
export type OwnedResource = { kind: 'container' | 'volume'; name: string; instanceId: string };

export interface NodeRuntime {
  list(): Promise<RuntimeInstance[]>;
  /**
   * The container's Docker inspect record with `Config.Env` values already masked (`KEY=••••`). `null` when there is
   * no container for this instance or it is not labelled for this Core.
   */
  inspect(instanceId: string): Promise<Record<string, unknown> | null>;
  ensure(instanceId: string, spec: ContainerSpec): Promise<{ recreated: boolean }>;
  start(instanceId: string): Promise<void>;
  stop(instanceId: string, timeoutSec: number): Promise<{ exitCode: number | null; finishedAt: Date | null }>;
  kill(instanceId: string): Promise<void>;
  remove(instanceId: string, opts: { volumes: boolean; volumeNames: string[] }): Promise<void>;
  pull(image: string, onProgress: (pct: number) => void, signal: AbortSignal): Promise<void>;
  imageLabels(image: string): Promise<Record<string, string> | null>;
  /**
   * `opts.since` is Docker's RFC 3339 UTC log timestamp text (a `LogLine.at`); runtimes reject any other format.
   */
  logs(
    instanceId: string,
    opts: { since?: string; tail?: number; follow: boolean; signal: AbortSignal },
  ): AsyncIterable<LogLine>;
  stdin(instanceId: string): Promise<{ write(line: string): Promise<void>; close(): void }>;
  exec(instanceId: string, argv: string[], opts: { timeoutSec: number; signal?: AbortSignal }): Promise<ExecResult>;
  events(signal: AbortSignal): AsyncIterable<{ instanceId: string; action: string }>;
  /** Every container and volume carrying this Core's id, whether or not an instance row exists. */
  ownedResources(): Promise<OwnedResource[]>;
  usedHostPorts(): Promise<Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }>>;
}

// ---- Stores (implemented in infra/db/repos) ----

export interface Logger {
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export type InstancePort = { name: string; host: number; container: number; protocol: 'tcp' | 'udp' };

export interface InstanceRecord {
  id: string;
  name: string;
  adapterId: string;
  imageRef: string;
  desired: Desired;
  state: State;
  flags: Array<'unhealthy'>;
  ports: InstancePort[];
  settings: Record<string, unknown>;
  memoryLimit: string | null;
  installedAt: Date | null;
  buildId: string | null;
  /** The available build id that already triggered a restart (loop guard, M5-02). */
  availableBuildId?: string | null;
  faultedReason: string | null;
  faultedAt: Date | null;
  crashCount: number;
  crashWindowStart: Date | null;
  nextRestartAt: Date | null;
  lastExitAt: Date | null;
  lastExitCode: number | null;
  runningSince: Date | null;
  lastStartedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InstancePatch = Partial<Omit<InstanceRecord, 'id' | 'createdAt'>>;

export interface InstanceStore {
  get(id: string): Promise<InstanceRecord | undefined>;
  list(): Promise<InstanceRecord[]>;
  insert(instance: InstanceRecord): Promise<void>;
  /** Applies the patch; `updatedAt` is set from the clock unless the patch has it. Undefined when no such row. */
  update(id: string, patch: InstancePatch): Promise<InstanceRecord | undefined>;
  delete(id: string): Promise<void>;
}

export type ScheduleKind = 'restart' | 'update-check';

export interface ScheduleRecord {
  instanceId: string;
  kind: ScheduleKind;
  enabled: boolean;
  timeOfDay: string | null;
  intervalMinutes: number | null;
  timeZone: string | null;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
}

export interface ScheduleRunPatch {
  lastRunAt?: Date | null;
  nextRunAt?: Date | null;
}

export interface ScheduleStore {
  get(instanceId: string, kind: ScheduleKind): Promise<ScheduleRecord | undefined>;
  list(instanceId?: string): Promise<ScheduleRecord[]>;
  upsert(schedule: ScheduleRecord): Promise<void>;
  /** Updates only the run columns, so a tick never rewrites a concurrent PUT's settings. */
  updateRun(instanceId: string, kind: ScheduleKind, patch: ScheduleRunPatch): Promise<void>;
}

export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobRecord {
  id: string;
  instanceId: string | null;
  kind: JobKind;
  state: JobState;
  step: string | null;
  progress: number | null;
  attempt: number;
  actor: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export type JobPatch = Partial<Omit<JobRecord, 'id' | 'createdAt'>>;

export interface JobLogEntry {
  jobId: string;
  seq: number;
  at: Date;
  line: string;
}

export type JobWithLog = JobRecord & { log: JobLogEntry[] };

export interface JobFilter {
  instanceId?: string;
  state?: JobState | JobState[];
  kind?: JobKind;
  limit?: number;
}

export interface JobStore {
  insert(job: JobRecord): Promise<void>;
  update(id: string, patch: JobPatch): Promise<JobRecord | undefined>;
  appendLog(entry: JobLogEntry): Promise<void>;
  get(id: string): Promise<JobWithLog | undefined>;
  /** Newest first. */
  list(filter?: JobFilter): Promise<JobRecord[]>;
  /** Jobs still `queued` or `running`. */
  listUnfinished(): Promise<JobRecord[]>;
}

export interface ActivityEntry {
  id: string;
  at: Date;
  actor: string;
  action: string;
  instanceId: string | null;
  jobId: string | null;
  result: 'ok' | 'failed';
  details: Record<string, unknown> | null;
}

export interface ActivityFilter {
  instanceId?: string;
  /** Return rows strictly older than this activity id, ordered by (`at`, `rowid`). */
  before?: string;
  limit?: number;
}

export interface ActivityStore {
  insert(entry: ActivityEntry): Promise<void>;
  /** Newest first. */
  list(filter?: ActivityFilter): Promise<ActivityEntry[]>;
}

// ---- Secrets and host ports (M2-06) ----

export interface SecretStore {
  get(instanceId: string, key: string): Promise<string | undefined>;
  set(instanceId: string, key: string, value: string): Promise<void>;
  /** Every secret of an instance, by key. */
  list(instanceId: string): Promise<Record<string, string>>;
}

export interface HostPortProbe {
  /** True when binding the port on `address` succeeds (and the socket is closed again). */
  isFree(port: number, protocol: 'tcp' | 'udp', address: string): Promise<boolean>;
}

// ---- Host doctor (M3-02) ----

export type CheckStatus = 'ok' | 'warn' | 'fail';

export type Check = { id: string; status: CheckStatus; detail: string; fix?: string };

export interface Doctor {
  run(): Promise<Check[]>;
}

// ---- Core logs (M3-01) ----

/** The read side of `infra/log.ts`'s log ring; `api` and `app` reach it through this port. */
export interface LogRingReader {
  query(filter?: { instanceId?: string; jobId?: string }): Array<Record<string, unknown>>;
}
