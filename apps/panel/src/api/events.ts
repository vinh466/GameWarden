import type { QueryClient } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import type { CoreEvent, InstanceSummary, JobLogData, JobSummary } from '@gamewarden/contracts';
import { useEffect, useState } from 'react';
import type { paths } from './schema.d.ts';

import { fetchMe } from './auth.ts';
import { ApiError, loginRedirectUrl } from './client.ts';
import { queryKeys } from './queryKeys.ts';

type InstanceListResponse = paths['/api/v1/instances']['get']['responses'][200]['content']['application/json'];
type InstanceDetailResponse = paths['/api/v1/instances/{id}']['get']['responses'][200]['content']['application/json'];
type JobDetailResponse = paths['/api/v1/jobs/{id}']['get']['responses'][200]['content']['application/json'];
type EventData<T extends CoreEvent['type']> = Extract<CoreEvent, { type: T }>['data'];

const EVENT_SOURCE_CLOSED = 2; // EventSource.CLOSED
const BANNER_DELAY_MS = 2_000;
const RECONNECT_DELAY_MS = 3_000;

export interface EventSourceLike {
  readyState: number;
  addEventListener(type: string, listener: (event: { data?: string }) => void): void;
  close(): void;
}

function browserEventSource(url: string): EventSourceLike {
  const source = new EventSource(url);
  return {
    get readyState() {
      return source.readyState;
    },
    addEventListener(type, listener) {
      source.addEventListener(type, (event) => {
        listener({ data: (event as MessageEvent<string>).data });
      });
    },
    close() {
      source.close();
    },
  };
}

function parseCoreEvent(type: string, raw: string): CoreEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  switch (type) {
    case 'hello':
      return { type, data: data as EventData<'hello'> };
    case 'instance.updated':
      return { type, data: data as InstanceSummary };
    case 'instance.removed':
      return { type, data: data as EventData<'instance.removed'> };
    case 'job.updated':
      return { type, data: data as JobSummary };
    case 'job.log':
      return { type, data: data as JobLogData };
    case 'activity.created':
      return { type, data: data as EventData<'activity.created'> };
    default:
      return null;
  }
}

function isFinalJobState(state: JobSummary['state']): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled';
}

type ActiveJob = InstanceSummary['activeJob'];

interface ActiveJobPatch {
  activeJob: ActiveJob;
  invalidate: boolean;
}

function patchActiveJob(active: ActiveJob, job: JobSummary): ActiveJobPatch {
  if (active === null) {
    if (job.state === 'queued' || job.state === 'running') {
      return {
        activeJob: { id: job.id, kind: job.kind, step: job.step, progress: job.progress },
        invalidate: false,
      };
    }
    return { activeJob: null, invalidate: false };
  }
  if (active.id !== job.id) return { activeJob: active, invalidate: true };
  if (isFinalJobState(job.state)) return { activeJob: null, invalidate: false };
  return { activeJob: { ...active, kind: job.kind, step: job.step, progress: job.progress }, invalidate: false };
}

function updateActiveJob(queryClient: QueryClient, job: JobSummary): void {
  if (job.instanceId === null) return;
  const instanceId = job.instanceId;
  let invalidate = false;
  queryClient.setQueryData<InstanceListResponse>(queryKeys.instances, (current) => {
    if (current === undefined) return current;
    let changed = false;
    const instances = current.instances.map((instance) => {
      if (instance.id !== instanceId) return instance;
      const { activeJob: next, invalidate: shouldInvalidate } = patchActiveJob(instance.activeJob, job);
      if (shouldInvalidate) invalidate = true;
      if (next === instance.activeJob) return instance;
      changed = true;
      return { ...instance, activeJob: next };
    });
    return changed ? { ...current, instances } : current;
  });
  queryClient.setQueryData<InstanceDetailResponse>(queryKeys.instance(instanceId), (current) => {
    if (current === undefined) return current;
    const { activeJob: next, invalidate: shouldInvalidate } = patchActiveJob(current.instance.activeJob, job);
    if (shouldInvalidate) invalidate = true;
    if (next === current.instance.activeJob) return current;
    return { ...current, instance: { ...current.instance, activeJob: next } };
  });
  if (invalidate) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.instances });
    void queryClient.invalidateQueries({ queryKey: queryKeys.instance(instanceId) });
  }
}

function upsertInstance(queryClient: QueryClient, summary: InstanceSummary): void {
  queryClient.setQueryData<InstanceListResponse>(queryKeys.instances, (current) => {
    if (current === undefined) return current;
    const index = current.instances.findIndex((instance) => instance.id === summary.id);
    if (index === -1) return { instances: [...current.instances, summary] };
    return {
      instances: current.instances.map((instance) => (instance.id === summary.id ? summary : instance)),
    };
  });
  queryClient.setQueryData<InstanceDetailResponse>(queryKeys.instance(summary.id), (current) => {
    if (current === undefined) return current;
    return { ...current, instance: { ...current.instance, ...summary } };
  });
  void queryClient.invalidateQueries({ queryKey: queryKeys.instance(summary.id) });
}

function removeInstance(queryClient: QueryClient, id: string): void {
  queryClient.setQueryData<InstanceListResponse>(queryKeys.instances, (current) => {
    if (current === undefined) return current;
    return { instances: current.instances.filter((instance) => instance.id !== id) };
  });
  queryClient.removeQueries({ queryKey: queryKeys.instance(id) });
}

function appendJobLog(queryClient: QueryClient, entry: JobLogData): void {
  queryClient.setQueryData<JobDetailResponse>(queryKeys.job(entry.jobId), (current) => {
    if (current === undefined) return current;
    if (current.log.some((line) => line.seq === entry.seq)) return current;
    const log = [...current.log, entry].sort((left, right) => left.seq - right.seq);
    return { ...current, log };
  });
}

/** Maps one Core event to its cache update or invalidation. */
export function applyEvent(queryClient: QueryClient, event: CoreEvent): void {
  switch (event.type) {
    case 'hello':
      void queryClient.invalidateQueries();
      break;
    case 'instance.updated':
      upsertInstance(queryClient, event.data);
      break;
    case 'instance.removed':
      removeInstance(queryClient, event.data.id);
      break;
    case 'job.updated':
      updateActiveJob(queryClient, event.data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(event.data.id) });
      break;
    case 'job.log':
      appendJobLog(queryClient, event.data);
      break;
    case 'activity.created':
      void queryClient.invalidateQueries({ queryKey: queryKeys.activity });
      break;
  }
}

function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  window.location.assign(loginRedirectUrl(window.location.pathname, window.location.search));
}

export interface LiveEventsOptions {
  createEventSource?: (url: string) => EventSourceLike;
  checkSession?: () => Promise<unknown>;
  onUnauthenticated?: () => void;
  onBannerChange?: (visible: boolean) => void;
}

/**
 * Opens the one event stream, maps events to the query cache, shows the connection banner after 2 s in error, and
 * RE-OPENS the stream when EventSource has closed for good (a non-200 answer) and the session is still valid.
 */
export function startLiveEvents(queryClient: QueryClient, options: LiveEventsOptions = {}): () => void {
  const createSource = options.createEventSource ?? browserEventSource;
  const checkSession = options.checkSession ?? fetchMe;
  const onUnauthenticated = options.onUnauthenticated ?? redirectToLogin;
  const onBannerChange = options.onBannerChange ?? (() => {});

  let stopped = false;
  let currentSource: EventSourceLike | null = null;
  let inError = false;
  let bannerVisible = false;
  let bannerTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const setBannerVisible = (visible: boolean) => {
    if (bannerVisible === visible) return;
    bannerVisible = visible;
    onBannerChange(visible);
  };

  const clearBannerTimer = () => {
    if (bannerTimer === null) return;
    clearTimeout(bannerTimer);
    bannerTimer = null;
  };

  const markError = () => {
    if (inError) return;
    inError = true;
    bannerTimer = setTimeout(() => {
      bannerTimer = null;
      if (!stopped && inError) setBannerVisible(true);
    }, BANNER_DELAY_MS);
  };

  const markHello = () => {
    inError = false;
    clearBannerTimer();
    setBannerVisible(false);
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) open();
    }, RECONNECT_DELAY_MS);
  };

  const handleClosed = async (source: EventSourceLike) => {
    source.close();
    if (currentSource === source) currentSource = null;
    try {
      await checkSession();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unauthenticated') {
        if (!stopped) onUnauthenticated();
        return;
      }
    }
    if (stopped) return;
    scheduleReconnect();
  };

  const open = () => {
    if (stopped || currentSource !== null) return;
    const source = createSource('/api/v1/events');
    currentSource = source;
    const eventTypes = [
      'hello',
      'instance.updated',
      'instance.removed',
      'job.updated',
      'job.log',
      'activity.created',
    ] as const;
    for (const type of eventTypes) {
      source.addEventListener(type, (event) => {
        if (stopped || currentSource !== source) return;
        if (type === 'hello') markHello();
        const coreEvent = parseCoreEvent(type, event.data ?? '');
        if (coreEvent !== null) applyEvent(queryClient, coreEvent);
      });
    }
    source.addEventListener('error', () => {
      if (stopped || currentSource !== source) return;
      markError();
      if (source.readyState !== EVENT_SOURCE_CLOSED) return;
      void handleClosed(source);
    });
  };

  open();

  return () => {
    stopped = true;
    clearBannerTimer();
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (currentSource !== null) {
      currentSource.close();
      currentSource = null;
    }
  };
}

/** Mounts the single live event stream and returns whether the connection banner should be visible. */
export function useLiveEvents(): boolean {
  const queryClient = useQueryClient();
  const [bannerVisible, setBannerVisible] = useState(false);

  useEffect(() => startLiveEvents(queryClient, { onBannerChange: setBannerVisible }), [queryClient]);

  return bannerVisible;
}
