import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  SCREENSHOT_DIR,
  SERVER_ID,
  SERVER_NAME,
  baseUrlFromEnv,
  ensureScreenshotDir,
  type ColorScheme,
} from './support.ts';

const WIDTHS = [390, 1280] as const;
const SCHEMES: readonly ColorScheme[] = ['light', 'dark'];

async function capture(page: Page, name: string, width: number, scheme: ColorScheme): Promise<void> {
  ensureScreenshotDir();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}-${width}-${scheme}.png`),
    fullPage: true,
    animations: 'disabled',
  });
}

async function unauthPage(browser: Browser, width: number, scheme: ColorScheme): Promise<Page> {
  const context = await browser.newContext({
    baseURL: baseUrlFromEnv(),
    viewport: { width, height: 844 },
    colorScheme: scheme,
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
}

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    test.describe(`${width}px ${scheme}`, () => {
      test.use({ viewport: { width, height: 844 }, colorScheme: scheme });

      test(`screenshots at ${width}px in ${scheme}`, async ({ page, browser }) => {
        const unauthenticated = await unauthPage(browser, width, scheme);
        await unauthenticated.goto('/setup');
        await expect(unauthenticated.getByRole('heading', { name: 'Set up GameWarden' })).toBeVisible();
        await expect(unauthenticated.getByText("Printed in Core's log:")).toBeVisible();
        await capture(unauthenticated, 'setup', width, scheme);

        await unauthenticated.goto('/login');
        await expect(unauthenticated.getByRole('heading', { name: 'Sign in' })).toBeVisible();
        await expect(unauthenticated.getByRole('button', { name: 'Sign in' })).toBeVisible();
        await capture(unauthenticated, 'login', width, scheme);
        await unauthenticated.context().close();

        await page.goto('/');
        await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
        await expect(page.getByRole('link', { name: SERVER_NAME })).toBeVisible();
        await expect(page.getByText('Fake game', { exact: true }).first()).toBeVisible();
        await capture(page, 'dashboard', width, scheme);

        await page.goto('/instances/new');
        await expect(page.getByRole('heading', { name: 'New server' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Use Fake game' })).toBeVisible();
        await capture(page, 'create', width, scheme);

        await page.getByRole('button', { name: 'Use Fake game' }).click();
        await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
        await expect(page.getByLabel('World name')).toBeVisible();
        await capture(page, 'create-form', width, scheme);

        await page.goto(`/instances/${SERVER_ID}`);
        await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
        await expect(page.getByText('Fake game', { exact: true }).first()).toBeVisible();
        await expect(page.getByText('Health', { exact: true }).first()).toBeVisible();
        await expect(page.getByText(/^(Running|Stopped)$/)).toBeVisible();
        await capture(page, 'server-overview', width, scheme);

        await page.getByRole('tab', { name: 'Console' }).click();
        await expect(page.getByRole('log', { name: 'Console' })).toBeVisible();
        await expect(page.getByText(/Game server ready/).first()).toBeVisible({ timeout: 30_000 });
        await capture(page, 'server-console', width, scheme);

        await page.getByRole('tab', { name: 'Settings' }).click();
        await expect(page.getByText('Applied at the next start.')).toBeVisible();
        await expect(page.getByLabel('World name')).toBeVisible();
        await capture(page, 'server-settings', width, scheme);

        await page.getByRole('tab', { name: 'Schedules' }).click();
        await expect(page.getByText('Daily restart')).toBeVisible();
        await expect(page.getByLabel('Time of day')).toBeVisible();
        const enabled = page.getByLabel('Enabled');
        const saveSchedule = page.locator('#schedule-restart-save');
        await enabled.click();
        await saveSchedule.click();
        await expect(page.getByText('Schedule saved.')).toBeVisible();
        await page.getByRole('button', { name: 'Close notification' }).click();
        await expect(page.getByText('Schedule saved.')).toBeHidden();
        await capture(page, 'server-schedules', width, scheme);
        // Leave the schedule disabled again so the image-update Core restart does not find a due restart.
        await enabled.click();
        await saveSchedule.click();
        await expect(page.getByText('Schedule saved.')).toBeVisible();
        await page.getByRole('button', { name: 'Close notification' }).click();
        await expect(page.getByText('Schedule saved.')).toBeHidden();

        await page.getByRole('tab', { name: 'Secrets' }).click();
        await expect(page.getByText('adminPassword', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Reveal' })).toBeVisible();
        await capture(page, 'server-secrets', width, scheme);

        await page.getByRole('tab', { name: 'Delete' }).click();
        await expect(page.getByText('Danger zone')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Delete server' })).toBeVisible();
        await capture(page, 'server-delete', width, scheme);

        await page.goto('/jobs');
        await expect(page.getByRole('heading', { name: 'Jobs' })).toBeVisible();
        await expect(page.getByText('Install', { exact: true }).first()).toBeVisible();
        await expect(page.getByText('Succeeded', { exact: true }).first()).toBeVisible();
        await capture(page, 'jobs', width, scheme);

        await page.goto('/activity');
        await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
        await expect(page.getByText(/created server smoke-one/).first()).toBeVisible();
        await capture(page, 'activity', width, scheme);

        await page.goto('/settings');
        await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
        await expect(page.getByText('Core id:')).toBeVisible();
        await expect(page.getByText('Docker socket')).toBeVisible();
        await expect(page.getByText('No API tokens yet.')).toBeVisible();
        await capture(page, 'settings', width, scheme);
      });
    });
  }
}
