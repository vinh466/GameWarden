import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

import {
  SCREENSHOT_DIR,
  SERVER_ID,
  SERVER_NAME,
  ensureScreenshotDir,
  fetchJobs,
  waitForInstanceState,
  type ColorScheme,
} from './support.ts';

const WIDTHS = [390, 1280] as const;
const SCHEMES: readonly ColorScheme[] = ['light', 'dark'];

async function capture(page: Page, name: string, width: number, scheme: ColorScheme): Promise<void> {
  ensureScreenshotDir();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}-${width}-${scheme}.png`),
    fullPage: true,
    animations: 'disabled',
  });
}

async function setView(page: Page, width: number, scheme: ColorScheme): Promise<void> {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForFunction(
    (expected) => document.documentElement.getAttribute('data-mantine-color-scheme') === expected,
    scheme,
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

test('image-update flow: offer → confirm modal → update succeeds', async ({ page }) => {
  await page.goto(`/instances/${SERVER_ID}`);
  await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 60_000 });
  await waitForInstanceState(page, 'running');

  const offer = page.getByText('Image update available: gamewarden-fake-game:test → gamewarden-fake-game:test-next');
  await expect(offer).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update image' })).toBeVisible();

  await page.getByRole('button', { name: 'Update image' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Update the image?')).toBeVisible();
  await expect(
    dialog.getByText('No announcement is sent: players are disconnected when the server stops.'),
  ).toBeVisible();

  for (const width of WIDTHS) {
    for (const scheme of SCHEMES) {
      await setView(page, width, scheme);
      await capture(page, 'image-update-modal', width, scheme);
    }
  }

  await setView(page, 1280, 'light');
  await dialog.getByRole('button', { name: 'Update image' }).click();
  await expect
    .poll(
      async () => {
        const jobs = await fetchJobs(page);
        return jobs.some((job) => job.kind === 'update-image' && job.state === 'succeeded');
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  await waitForInstanceState(page, 'running');
  await expect(page.getByText(/Image update available/)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const response = await page.request.get(`/api/v1/instances/${SERVER_ID}`);
  const body = (await response.json()) as { instance: { image: string } };
  expect(body.instance.image).toBe('gamewarden-fake-game:test-next');
  await capture(page, 'image-update-done', 1280, 'light');
});
