export const queryKeys = {
  instances: ['instances'] as const,
  instance: (id: string) => ['instance', id] as const,
  jobs: ['jobs'] as const,
  job: (id: string) => ['job', id] as const,
  activity: ['activity'] as const,
  setup: ['setup'] as const,
  me: ['me'] as const,
} as const;
