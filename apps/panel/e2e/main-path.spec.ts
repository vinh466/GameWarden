import { expect, test } from '@playwright/test';

import { SERVER_NAME, TEST_PASSWORD, TEST_USERNAME, saveAuthState, signIn, waitForInstanceState } from './support.ts';

test('main path: empty dashboard → create → running → console ready → save → stop → sign out', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('No servers yet')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('link', { name: 'Create server' }).click();
  await expect(page.getByRole('heading', { name: 'New server' })).toBeVisible();
  await expect(page.getByText('Choose a game for the new server.')).toBeVisible();
  await page.getByRole('button', { name: 'Use Fake game' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill(SERVER_NAME);
  await page.getByRole('button', { name: 'Create server' }).click();

  await expect(page.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible({ timeout: 90_000 });
  await waitForInstanceState(page, 'running');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(page.getByRole('log', { name: 'Console' })).toBeVisible();
  await expect(page.getByText(/Game server ready/).first()).toBeVisible({ timeout: 30_000 });

  await page.getByLabel('Command').fill('save');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(/Saving world 'world' \(command\)/)).toBeVisible();
  await expect(page.getByText(/World saved to .*world\.world/).last()).toBeVisible();

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible({ timeout: 30_000 });
  await waitForInstanceState(page, 'stopped');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Later projects run with the saved session; sign in again because signing out revoked the old one.
  await signIn(page, TEST_USERNAME, TEST_PASSWORD);
  await saveAuthState(page);
});
