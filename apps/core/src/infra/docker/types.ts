// Hand-written response types for the Docker Engine API fields Core uses (S3 note, fact 27).

import { z } from 'zod';

export type DockerClientOptions = {
  socketPath: string;
  apiVersion?: string;
};

export type DockerVersion = { Version: string; ApiVersion: string; MinAPIVersion: string };

export type DockerInfo = {
  ServerVersion: string;
  ApiVersion: string;
  LiveRestoreEnabled: boolean;
  DockerRootDir: string;
  MemTotal: number;
};

export type ContainerPort = { IP?: string; PrivatePort: number; PublicPort?: number; Type: string };

export type PortBinding = { HostIp?: string | null | undefined; HostPort?: string | null | undefined };
export type PortBindings = Record<string, Array<PortBinding | null> | null> | null;

export type ContainerSummary = {
  Id: string;
  Names: string[];
  Image: string;
  State: string;
  Labels: Record<string, string>;
  Ports: ContainerPort[];
};

export type ContainerInspect = {
  Id: string;
  Name: string;
  Created: string;
  State: {
    Status: string;
    Running: boolean;
    ExitCode: number;
    StartedAt: string;
    FinishedAt: string;
    Health?: { Status: string };
  };
  Config: { Image: string; Labels: Record<string, string> };
  HostConfig: { Memory: number; PortBindings?: PortBindings | undefined };
};

/** The body of `POST /containers/create`; Docker validates the rest. */
export type ContainerCreateBody = { Image: string } & Record<string, unknown>;

export type VolumeSummary = { name: string; labels: Record<string, string> };

export type ImageInspect = { id: string; labels: Record<string, string> };

export type LogStream = 'stdout' | 'stderr';

/** `at` is Docker's RFC 3339 timestamp with nine fraction digits, as text. */
export type LogLine = { at: string; stream: LogStream; text: string };

export type LogsOptions = {
  since?: string;
  tail?: number | 'all';
  follow: boolean;
  signal?: AbortSignal;
};

export type StdinAttachment = {
  write(line: string): Promise<void>;
  close(): void;
};

export type ExecOptions = { timeoutSec: number; signal?: AbortSignal };
export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export type EventsOptions = {
  since?: string;
  labels: Record<string, string>;
  signal?: AbortSignal;
};

/** `timeNano` is a string: the number does not fit a JavaScript integer (S3 fact 18). */
export type ContainerEvent = {
  id: string;
  action: string;
  timeNano: string;
  labels: Record<string, string>;
};

export type DockerClient = {
  ping(): Promise<void>;
  version(): Promise<DockerVersion>;
  info(): Promise<DockerInfo>;
  listContainers(opts: { all: boolean; labels: Record<string, string> }): Promise<ContainerSummary[]>;
  inspectContainer(id: string): Promise<ContainerInspect>;
  /** The full inspect record for the debug API, with `Config.Env` values masked inside infra. */
  inspectContainerFull(id: string): Promise<Record<string, unknown>>;
  createContainer(name: string, body: ContainerCreateBody): Promise<{ id: string }>;
  startContainer(id: string): Promise<void>;
  stopContainer(id: string, timeoutSec: number): Promise<void>;
  killContainer(id: string): Promise<void>;
  removeContainer(id: string, opts: { force: boolean }): Promise<void>;
  waitContainer(id: string, signal?: AbortSignal): Promise<{ exitCode: number }>;
  createVolume(name: string, labels: Record<string, string>): Promise<void>;
  listVolumes(labels: Record<string, string>): Promise<VolumeSummary[]>;
  removeVolume(name: string): Promise<void>;
  pullImage(ref: string, onProgress: (percent: number) => void, signal?: AbortSignal): Promise<void>;
  inspectImage(ref: string): Promise<ImageInspect | null>;
  logs(id: string, opts: LogsOptions): AsyncIterable<LogLine>;
  attachStdin(id: string): Promise<StdinAttachment>;
  exec(id: string, argv: string[], opts: ExecOptions): Promise<ExecResult>;
  events(opts: EventsOptions): AsyncIterable<ContainerEvent>;
};

// Parsed at the boundary (conventions: `unknown` and a zod parse for Docker responses that matter).
export const versionSchema = z.object({
  Version: z.string(),
  ApiVersion: z.string(),
  MinAPIVersion: z.string().default(''),
});

export const infoSchema = z.object({
  ServerVersion: z.string(),
  LiveRestoreEnabled: z.boolean().default(false),
  DockerRootDir: z.string(),
  MemTotal: z.number(),
});

export const inspectSchema = z.object({
  Id: z.string(),
  Name: z.string(),
  Created: z.string(),
  State: z.object({
    Status: z.string(),
    Running: z.boolean(),
    ExitCode: z.number(),
    StartedAt: z.string(),
    FinishedAt: z.string(),
    Health: z.object({ Status: z.string() }).optional(),
  }),
  Config: z.object({ Image: z.string(), Labels: z.record(z.string(), z.string()).nullish() }),
  HostConfig: z.object({
    Memory: z.number().default(0),
    PortBindings: z
      .record(
        z.string(),
        z.array(z.object({ HostIp: z.string().nullish(), HostPort: z.string().nullish() }).nullable()).nullable(),
      )
      .nullish(),
  }),
});

export const createSchema = z.object({ Id: z.string() });
export const waitSchema = z.object({ StatusCode: z.number() });
export const execInspectSchema = z.object({ ExitCode: z.number().nullable() });
