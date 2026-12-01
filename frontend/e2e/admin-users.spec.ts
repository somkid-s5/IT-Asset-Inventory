import { test, expect } from '@playwright/test';

test.describe('Admin Users Management', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test.beforeEach(async ({ page }) => {
    await page.goto('/dashboard/users');
    await expect(page.getByRole('heading', { name: 'System Access & User Directory' })).toBeVisible({ timeout: 10000 });
  });

  test('should display user role tabs and inline permissions', async ({ page }) => {
    await expect(page.getByRole('button', { name: /Admins/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Editors/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Viewers/ })).toBeVisible();
  });

  test('should search by username as well as display name', async ({ page }) => {
    const searchInput = page.getByPlaceholder('Search name or @username...');
    await searchInput.fill('@soc_analyst');

    const directory = page.getByRole('table');
    await expect(directory.getByText('@soc_analyst', { exact: true })).toBeVisible();
    await expect(directory.getByText('@admin', { exact: true })).toHaveCount(0);
  });

  test('should validate add user form', async ({ page }) => {
    await page.getByRole('button', { name: 'Add New User' }).click();

    // Fill in display name and username
    await page.getByLabel('Display Name').fill('Test User');
    await page.getByLabel('Username').fill('test_user_validate');
    // Use an invalid/weak password to trigger backend/frontend custom validation
    await page.getByLabel('Password').fill('short');

    await page.getByRole('button', { name: 'Create User' }).click();

    const dialog = page.getByRole('dialog', { name: 'Add New User' });
    await expect(dialog.getByRole('alert')).toHaveText('Password must be at least 8 characters and include uppercase, lowercase, and a number');
    await expect(dialog.getByLabel('Password')).toHaveAttribute('aria-invalid', 'true');

    // Check that dialog remains open after failed validation
    await expect(page.getByRole('heading', { name: 'Add New User' })).toBeVisible();
  });
});
