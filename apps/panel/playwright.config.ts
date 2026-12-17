import path from 'node:path';
import { defineConfig } from '@playwright/test';

import { SCREENSHOT_DIR, STORAGE_STATE, baseUrlFromEnv } from './e2e/support.ts';

export default defineConfig({
  testDir: './e2e',
  outputDir: path.join(SCREENSHOT_DIR, '.results'),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: baseUrlFromEnv(),
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /setup\.spec\.ts$/,
      use: { storageState: { cookies: [], origins: [] } },
    },
    {
      name: 'main-path',
      testMatch: /main-path\.spec\.ts$/,
      dependencies: ['setup'],
      use: { storageState: STORAGE_STATE },
    },
    {
      name: 'quality',
      testMatch: /(a11y|phone)\.spec\.ts$/,
      dependencies: ['main-path'],
      use: { storageState: STORAGE_STATE },
    },
    {
      name: 'screenshots',
      testMatch: /screenshots\.spec\.ts$/,
      dependencies: ['quality'],
      use: { storageState: STORAGE_STATE },
    },
    {
      // The runner starts a second Core phase pinned to a newer local image tag for this project.
      name: 'image-update',
      testMatch: /image-update\.spec\.ts$/,
      use: { storageState: STORAGE_STATE },
    },
  ],
});
