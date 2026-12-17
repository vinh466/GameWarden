import { expect, test, type Page } from '@playwright/test';

import { SERVER_NAME, fetchJobs, waitForInstanceState } from './support.ts';

test.use({ viewport: { width: 390, height: 844 } });

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'page should fit 390 px without horizontal scroll').toBeLessThanOrEqual(1);
}

test('REQ-QUAL-002: phone dashboard actions and console tail work at 390 x 844', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: SERVER_NAME })).toBeVisible();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 60_000 });
  await waitForInstanceState(page, 'running');

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible({ timeout: 30_000 });
  await waitForInstanceState(page, 'stopped');

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 60_000 });
  await waitForInstanceState(page, 'running');

  const restartJobsBefore = (await fetchJobs(page)).filter((job) => job.kind === 'restart').map((job) => job.id);
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect
    .poll(
      async () => {
        const jobs = await fetchJobs(page);
        return jobs.some(
          (job) => job.kind === 'restart' && !restartJobsBefore.includes(job.id) && job.state === 'succeeded',
        );
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 60_000 });
  await waitForInstanceState(page, 'running');
  await expectNoHorizontalOverflow(page);

  await page.getByRole('link', { name: SERVER_NAME }).click();
  await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(page.getByRole('log', { name: 'Console' })).toBeVisible();
  await expect(page.getByText(/Game server ready/).first()).toBeVisible({ timeout: 30_000 });

  const savingLines = page.getByText(/Saving world 'world' \(command\)/);
  const savingBefore = await savingLines.count();
  await page.getByLabel('Command').fill('save');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => savingLines.count()).toBeGreaterThan(savingBefore);
  await expectNoHorizontalOverflow(page);
});
