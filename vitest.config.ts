import { defineConfig } from 'vitest/config';

const excluded = [
  '**/node_modules/**',
  '**/dist/**',
  '**/coverage/**',
  '**/spikes/**',
  '**/images/**',
  '**/archive/**',
  '**/docs/**',
  '**/scripts/**',
  '**/.claude/**',
  '**/.worktrees/**',
  '**/.orchestrator/**',
];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['**/*.test.ts'],
          exclude: [...excluded, '**/*.docker.test.ts'],
        },
      },
      {
        test: {
          name: 'docker',
          include: ['**/*.docker.test.ts'],
          exclude: excluded,
          testTimeout: 120_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
