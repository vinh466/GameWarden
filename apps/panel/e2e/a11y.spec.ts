import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

import { SERVER_NAME, baseUrlFromEnv, openServerTab, type ColorScheme } from './support.ts';

const SCHEMES: readonly ColorScheme[] = ['light', 'dark'];

async function audit(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    blocking.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => node.target.join(' ')),
    })),
    `${label}: serious or critical axe violations`,
  ).toEqual([]);
}

async function unauthPage(browser: Browser, colorScheme: ColorScheme): Promise<Page> {
  const context = await browser.newContext({
    baseURL: baseUrlFromEnv(),
    colorScheme,
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
}

for (const scheme of SCHEMES) {
  test.describe(`${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test(`A11Y: setup and login (${scheme})`, async ({ browser }) => {
      const page = await unauthPage(browser, scheme);

      await page.goto('/setup');
      await expect(page.getByRole('heading', { name: 'Set up GameWarden' })).toBeVisible();
      await expect(page.getByText("Printed in Core's log:")).toBeVisible();
      await audit(page, `setup (${scheme})`);

      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await audit(page, `login (${scheme})`);

      await page.context().close();
    });

    test(`A11Y: dashboard (${scheme})`, async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      await expect(page.getByRole('link', { name: SERVER_NAME })).toBeVisible();
      await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
      await audit(page, `dashboard (${scheme})`);
    });

    test(`A11Y: create (${scheme})`, async ({ page }) => {
      await page.goto('/instances/new');
      await expect(page.getByRole('heading', { name: 'New server' })).toBeVisible();
      await expect(page.getByText('Choose a game for the new server.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Use Fake game' })).toBeVisible();
      await audit(page, `create picker (${scheme})`);

      await page.getByRole('button', { name: 'Use Fake game' }).click();
      await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
      await expect(page.getByLabel('World name')).toBeVisible();
      await audit(page, `create form (${scheme})`);
    });

    test(`A11Y: server page (${scheme})`, async ({ page }) => {
      await openServerTab(page, 'Overview');
      await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
      await expect(page.getByText('Fake game', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Image', { exact: true }).first()).toBeVisible();
      await audit(page, `server overview (${scheme})`);

      await page.getByRole('tab', { name: 'Console' }).click();
      await expect(page.getByRole('log', { name: 'Console' })).toBeVisible();
      await audit(page, `server console (${scheme})`);

      await page.getByRole('tab', { name: 'Settings' }).click();
      await expect(page.getByText('Applied at the next start.')).toBeVisible();
      await expect(page.getByLabel('World name')).toBeVisible();
      await audit(page, `server settings (${scheme})`);

      await page.getByRole('tab', { name: 'Schedules' }).click();
      await expect(page.getByText('Daily restart')).toBeVisible();
      await expect(page.getByLabel('Time of day')).toBeVisible();
      await audit(page, `server schedules (${scheme})`);

      await page.getByRole('tab', { name: 'Secrets' }).click();
      await expect(page.getByText('adminPassword', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Reveal' })).toBeVisible();
      await audit(page, `server secrets (${scheme})`);

      await page.getByRole('tab', { name: 'Delete' }).click();
      await expect(page.getByText('Danger zone')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Delete server' })).toBeVisible();
      await audit(page, `server delete (${scheme})`);
    });

    test(`A11Y: jobs (${scheme})`, async ({ page }) => {
      await page.goto('/jobs');
      await expect(page.getByRole('heading', { name: 'Jobs' })).toBeVisible();
      await expect(page.getByText('Install', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Succeeded', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await audit(page, `jobs (${scheme})`);
    });

    test(`A11Y: activity (${scheme})`, async ({ page }) => {
      await page.goto('/activity');
      await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
      await expect(page.getByText(/created server smoke-one/).first()).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await audit(page, `activity (${scheme})`);
    });

    test(`A11Y: settings (${scheme})`, async ({ page }) => {
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
      await expect(page.getByText('Core id:')).toBeVisible();
      await expect(page.getByText('Host doctor')).toBeVisible();
      await expect(page.getByText('Docker socket')).toBeVisible();
      await expect(page.getByText('No API tokens yet.')).toBeVisible();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await audit(page, `settings (${scheme})`);
    });
  });
}
