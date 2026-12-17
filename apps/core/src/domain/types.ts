export type Desired = 'running' | 'stopped';

export type State =
  'not-installed' | 'installing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'updating' | 'faulted';

export type ContainerStatus = 'created' | 'running' | 'paused' | 'restarting' | 'removing' | 'exited' | 'dead';

export type Health = 'none' | 'starting' | 'healthy' | 'unhealthy';

export interface ContainerInfo {
  status: ContainerStatus;
  health: Health;
  startedAt: Date | null;
  finishedAt: Date | null;
  exitCode: number | null;
  specHash: string;
}

export interface CrashRecord {
  count: number;
  windowStart: Date | null;
  nextRestartAt: Date | null;
  lastExitAt: Date | null;
  runningSince: Date | null;
}

export type JobKind = 'install' | 'start' | 'stop' | 'restart' | 'delete' | 'update-image' | 'update-check';

export type ActiveJob = { kind: JobKind; step: string } | null;

export interface ContainerSpec {
  image: string;
  env: Record<string, string>;
  ports: Array<{
    host: number;
    container: number;
    protocol: 'tcp' | 'udp';
    bindAddress: string;
  }>;
  volumes: Array<{ name: string; mountPath: string }>;
  memoryLimitBytes: number | null;
  stopTimeoutSec: number;
  labels: Record<string, string>;
}
