// REQ-QUAL-005: a seeded secret appears nowhere in stdout, console ring/stream, activity, SSE or GET responses.
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AdapterDetailResponse,
  AdapterListResponse,
  ActivityListResponse,
  CreateInstanceResponse,
  DebugConfigResponse,
  DebugDoctorResponse,
  DebugLogsResponse,
  DebugQueuesResponse,
  DebugReconcileResponse,
  DebugRuntimeResponse,
  InstanceDetailResponse,
  InstanceListResponse,
  InstanceResponse,
  JobDetailResponse,
  JobListResponse,
} from '@gamewarden/contracts';

import { cleanupAll, sleep, startCore, until, type CoreProcess } from '../helpers/core-process.ts';
import { openStream, type SseReader } from '../sse-client.ts';

const INSTANCE = 'leak-check';
const SECRET = 'known-admin-pass-4f9c';
const MASK = '••••';

function lineText(frame: { event: string; data: unknown }): string | undefined {
  if (frame.event !== 'line') return undefined;
  const text = (frame.data as { text?: unknown }).text;
  return typeof text === 'string' ? text : undefined;
}

describe('secrets against real Docker', { timeout: 150_000 }, () => {
  let core: CoreProcess | undefined;
  const readers: SseReader[] = [];

  afterEach(async () => {
    for (const reader of readers.splice(0)) reader.close();
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('never leaks a seeded adminPassword on any channel', async () => {
    core = await startCore();
    const events = await openStream(`${core.baseUrl}/api/v1/events`, { cookie: core.cookie });
    readers.push(events);
    await events.waitFor((frame) => frame.event === 'hello');

    const id = INSTANCE;
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: id,
      adapterId: 'fake-game',
      secrets: { adminPassword: SECRET },
      startAfterInstall: false,
    });
    await until(
      'the install job to succeed',
      async () => {
        const detail = await core!.get<JobDetailResponse>(`/api/v1/jobs/${created.jobId}`);
        return detail.job.state === 'succeeded' ? detail.job : undefined;
      },
      60_000,
    );
    await until(
      'the instance to be installed and stopped',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.installedAt !== null && instance.state === 'stopped' && instance.activeJob === null
          ? instance
          : undefined;
      },
      30_000,
    );

    await core.post<InstanceResponse>(`/api/v1/instances/${id}/actions/start`);
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const consoleStream = await openStream(`${core.baseUrl}/api/v1/instances/${id}/console`, {
      cookie: core.cookie,
    });
    readers.push(consoleStream);
    await consoleStream.waitFor((frame) => frame.event === 'state', 10_000);

    await core.post<void>(`/api/v1/instances/${id}/console`, { line: 'save' });
    await consoleStream.waitFor((frame) => {
      const text = lineText(frame);
      return text !== undefined && text.includes('Saving world');
    }, 10_000);

    // The fake game echoes unknown commands: the secret goes through stdin into the container log.
    await core.post<void>(`/api/v1/instances/${id}/console`, { line: SECRET });
    await consoleStream.waitFor((frame) => {
      const text = lineText(frame);
      return text !== undefined && text.includes('Unknown command');
    }, 10_000);

    // A fresh console stream replays the instance's console ring.
    const consoleReplay = await openStream(`${core.baseUrl}/api/v1/instances/${id}/console`, {
      cookie: core.cookie,
    });
    readers.push(consoleReplay);
    await consoleReplay.waitFor((frame) => {
      const text = lineText(frame);
      return text !== undefined && text.includes('Unknown command');
    }, 10_000);

    await core.post<InstanceResponse>(`/api/v1/instances/${id}/actions/stop`);
    await until(
      'the instance to be stopped',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'stopped' && instance.activeJob === null ? instance : undefined;
      },
      30_000,
    );

    const failedConsole = await core.request('POST', `/api/v1/instances/${id}/console`, { line: SECRET });
    expect(failedConsole.status).toBe(409);
    expect(JSON.stringify(failedConsole.body)).not.toContain(SECRET);

    // Give the event and console streams 5 s of coverage after the operations.
    await sleep(5_000);

    const activity = await core.get<ActivityListResponse>(`/api/v1/activity?instanceId=${id}&limit=200`);
    const responses: Record<string, string> = {
      instances: JSON.stringify(await core.get<InstanceListResponse>('/api/v1/instances')),
      detail: JSON.stringify(await core.get<InstanceDetailResponse>(`/api/v1/instances/${id}`)),
      jobs: JSON.stringify(await core.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`)),
      activity: JSON.stringify(activity),
      adapters: JSON.stringify(await core.get<AdapterListResponse>('/api/v1/adapters')),
      adapterDetail: JSON.stringify(await core.get<AdapterDetailResponse>('/api/v1/adapters/fake-game')),
      debugReconcile: JSON.stringify(await core.get<DebugReconcileResponse>('/api/v1/debug/reconcile')),
      debugQueues: JSON.stringify(await core.get<DebugQueuesResponse>('/api/v1/debug/queues')),
      debugRuntime: JSON.stringify(await core.get<DebugRuntimeResponse>(`/api/v1/debug/runtime/${id}`)),
      debugConfig: JSON.stringify(await core.get<DebugConfigResponse>('/api/v1/debug/config')),
      debugDoctor: JSON.stringify(await core.get<DebugDoctorResponse>('/api/v1/debug/doctor')),
      debugLogs: JSON.stringify(await core.get<DebugLogsResponse>('/api/v1/debug/logs?limit=2000')),
    };
    const jobList = JSON.parse(responses.jobs ?? '{"jobs":[]}') as JobListResponse;
    for (const job of jobList.jobs) {
      responses[`job:${job.kind}`] = JSON.stringify(await core.get<JobDetailResponse>(`/api/v1/jobs/${job.id}`));
    }

    const stdout = core.stdout();
    const consoleLive = JSON.stringify(consoleStream.frames);
    const consoleRing = JSON.stringify(consoleReplay.frames);
    const eventsText = JSON.stringify(events.frames);

    expect(events.frames.some((frame) => frame.event !== 'hello')).toBe(true);

    // Positive controls on the channels that carry the console line or the stdin text.
    const liveUnknown = consoleStream.frames
      .map((frame) => lineText(frame))
      .find((text) => text?.includes('Unknown command'));
    const replayUnknown = consoleReplay.frames
      .map((frame) => lineText(frame))
      .find((text) => text?.includes('Unknown command'));
    expect(liveUnknown).toContain(MASK);
    expect(liveUnknown).not.toContain(SECRET);
    expect(replayUnknown).toContain(MASK);
    expect(replayUnknown).not.toContain(SECRET);
    expect(activity.activity.some((row) => row.action === 'instance.console' && row.details?.line === MASK)).toBe(true);
    const consoleEvent = events.frames.find((frame) => {
      if (frame.event !== 'activity.created') return false;
      const data = frame.data as { action?: unknown; details?: { line?: unknown } | null };
      return data.action === 'instance.console' && data.details?.line === MASK;
    });
    expect(consoleEvent).toBeDefined();

    const channels: Record<string, string> = {
      stdout,
      stderr: core.stderr(),
      consoleLive,
      consoleRing,
      events: eventsText,
      failedConsole: JSON.stringify(failedConsole.body),
      ...responses,
    };
    for (const [channel, text] of Object.entries(channels)) {
      expect(text, `${channel} must not contain the secret`).not.toContain(SECRET);
    }
  });
});
