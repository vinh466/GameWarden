import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

export const TEST_USERNAME = 'operator';
export const TEST_PASSWORD = 'correct-horse-battery-staple';
export const SERVER_NAME = 'smoke-one';
export const SERVER_ID = SERVER_NAME;

export const E2E_DIR = fileURLToPath(new URL('.', import.meta.url));
export const SCREENSHOT_DIR = path.join(E2E_DIR, 'screenshots');
export const STORAGE_STATE = path.join(SCREENSHOT_DIR, '.storage-state.json');

export type ColorScheme = 'light' | 'dark';

export function ensureScreenshotDir(): void {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

export function setupTokenFromEnv(): string {
  const token = process.env.E2E_SETUP_TOKEN;
  if (token === undefined || token.length === 0) {
    throw new Error('E2E_SETUP_TOKEN is missing; run pnpm test:e2e');
  }
  return token;
}

export function baseUrlFromEnv(): string {
  const url = process.env.E2E_BASE_URL;
  if (url === undefined || url.length === 0) {
    throw new Error('E2E_BASE_URL is missing; run pnpm test:e2e');
  }
  return url;
}

export async function signIn(page: Page, username = TEST_USERNAME, password = TEST_PASSWORD): Promise<void> {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

export async function saveAuthState(page: Page): Promise<void> {
  ensureScreenshotDir();
  await page.context().storageState({ path: STORAGE_STATE });
}

export async function openDashboard(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: SERVER_NAME })).toBeVisible();
}

export async function openServer(page: Page): Promise<void> {
  await openDashboard(page);
  await page.getByRole('link', { name: SERVER_NAME }).click();
  await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
}

export async function openServerTab(page: Page, tabName: string): Promise<void> {
  await openServer(page);
  await page.getByRole('tab', { name: tabName }).click();
}

export interface InstanceSummaryForTest {
  state: string;
  activeJob: unknown;
}

export async function fetchInstanceSummary(page: Page): Promise<InstanceSummaryForTest> {
  const response = await page.request.get(`/api/v1/instances/${SERVER_ID}`);
  expect(response.ok(), await response.text()).toBe(true);
  const body = (await response.json()) as { instance: InstanceSummaryForTest };
  return body.instance;
}

export async function waitForInstanceState(
  page: Page,
  expected: string,
  timeout = 60_000,
): Promise<InstanceSummaryForTest> {
  let latest: InstanceSummaryForTest = { state: '', activeJob: null };
  await expect
    .poll(
      async () => {
        latest = await fetchInstanceSummary(page);
        return latest.state;
      },
      { timeout, message: `instance ${SERVER_ID} should become ${expected}` },
    )
    .toBe(expected);
  await expect
    .poll(
      async () => {
        latest = await fetchInstanceSummary(page);
        return latest.activeJob;
      },
      { timeout, message: `instance ${SERVER_ID} should have no active job` },
    )
    .toBeNull();
  return latest;
}

export interface JobListItem {
  id: string;
  kind: string;
  state: string;
}

export async function fetchJobs(page: Page): Promise<JobListItem[]> {
  const response = await page.request.get(`/api/v1/jobs?instanceId=${SERVER_ID}&limit=200`);
  expect(response.ok(), await response.text()).toBe(true);
  const body = (await response.json()) as { jobs: JobListItem[] };
  return body.jobs;
}
