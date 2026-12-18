import { expect, test } from '@playwright/test';

import { TEST_PASSWORD, TEST_USERNAME, saveAuthState, setupTokenFromEnv } from './support.ts';

test('first run: setup with the logged token reaches an empty dashboard', async ({ page }) => {
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Set up GameWarden' })).toBeVisible();
  await expect(page.getByText("Printed in Core's log:")).toBeVisible();

  await page.getByLabel('Setup token').fill(setupTokenFromEnv());
  await page.getByLabel('Username').fill(TEST_USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  await page.getByLabel('Repeat password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('No servers yet')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await saveAuthState(page);
});
