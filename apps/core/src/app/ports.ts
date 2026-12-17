// Ports that `app` defines and `infra` implements (architecture overview, NodeRuntime).
import type { ContainerInfo, ContainerSpec } from '../domain/types.ts';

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

export interface NodeRuntime {
  list(): Promise<RuntimeInstance[]>;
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
  usedHostPorts(): Promise<Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }>>;
}
