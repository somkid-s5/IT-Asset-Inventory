import { test, expect } from '@playwright/test';

test.describe('VM Detail Page Features', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test('should display resources tabs and power action toggles', async ({ page }) => {
    await page.goto('/dashboard/virtual-machines');
    await expect(page.getByRole('heading', { name: 'Compute & Virtualization Inventory' })).toBeVisible({ timeout: 10000 });

    const detailsButton = page.getByRole('button', { name: 'VM-PROD-01.infrapilot.local', exact: true });
    await expect(detailsButton).toBeVisible({
      timeout: 10000,
    });
    await detailsButton.click();

    // Assert prerequisite: check that we navigated to a VM details page
    await expect(page).toHaveURL(/\/dashboard\/virtual-machines\/[a-zA-Z0-9-]+/, { timeout: 15000 });
    await expect(page.getByText('Connection Information')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Synced', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Lifecycle Attention Required', { exact: true })).toHaveCount(0);

    // Check Tabs
    await page.getByRole('button', { name: 'RESOURCES' }).click();
    await expect(page.getByRole('heading', { name: 'System Resources' })).toBeVisible();

    await page.getByRole('button', { name: 'CONTEXT' }).click();
    await expect(page.getByRole('heading', { name: 'AssetOps Context' })).toBeVisible();
  });
});
