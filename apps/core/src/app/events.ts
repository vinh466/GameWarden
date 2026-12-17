import type { CoreEvent } from '@gamewarden/contracts';

import { redactSecrets } from '../shared/redact.ts';
import type { Logger } from './ports.ts';

export type EventListener = (event: CoreEvent) => void;

function eventIds(event: CoreEvent): Record<string, unknown> {
  switch (event.type) {
    case 'instance.updated':
    case 'instance.removed':
      return { instanceId: event.data.id };
    case 'job.updated':
      return { instanceId: event.data.instanceId, jobId: event.data.id };
    case 'job.log':
      return { jobId: event.data.jobId };
    case 'activity.created':
      return { instanceId: event.data.instanceId, jobId: event.data.jobId, actor: event.data.actor };
    case 'hello':
      return {};
  }
}

/** In-process typed event bus. A throwing subscriber is logged and never breaks `emit` or the other subscribers. */
export class EventBus {
  private readonly listeners = new Set<EventListener>();

  private readonly logger: Logger | undefined;

  constructor(logger?: Logger) {
    this.logger = logger;
  }

  emit(event: CoreEvent): void {
    const safe = redactSecrets(event);
    for (const listener of [...this.listeners]) {
      try {
        listener(safe);
      } catch (error) {
        this.logger?.error({ event: event.type, ...eventIds(event), error: String(error) }, 'event subscriber threw');
      }
    }
  }

  subscribe(fn: EventListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}
