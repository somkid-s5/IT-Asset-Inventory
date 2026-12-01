import { test, expect } from '@playwright/test';

test.describe('vCenter Sources Management', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test.beforeEach(async ({ page }) => {
    await page.goto('/dashboard/virtual-machines/sources');
    await expect(
      page.getByRole('heading', { name: 'vCenter Connections', exact: true }),
    ).toBeVisible({ timeout: 10000 });
  });

  test('shows source setup and validates connection details before save', async ({ page }) => {
    await page.getByRole('button', { name: 'Add vCenter' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add vCenter Source' });
    await expect(page.getByRole('heading', { name: 'Add vCenter Source' })).toBeVisible();
    await expect(dialog.getByText('Sync Interval', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Add vCenter Source' }).getByRole('alert')).toHaveText('Enter an endpoint before testing the connection.');
  });
});

test.describe('vCenter source lifecycle against PostgreSQL', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test('preserves source credentials on metadata edits, retries a failed sync, archives/restores, and audits each change', async ({ page }) => {
    test.setTimeout(120_000);
    const sourceName = `acceptance-vcenter-${Date.now()}`;
    const firstEndpoint = 'https://vcenter.mock';
    const changedEndpoint = 'https://vcenter-new.mock';
    let failNextSync = true;
    let deferNextSync = false;
    let releaseSyncResponse: () => void = () => {};
    let signalSyncStarted: () => void = () => {};
    let syncStarted: Promise<void> = Promise.resolve();
    let syncResponseGate: Promise<void> = Promise.resolve();
    let manualSyncRequests = 0;

    page.on('request', (request) => {
      const pathname = new URL(request.url()).pathname;
      if (
        request.method() === 'POST' &&
        /^\/api\/vm\/sources\/(?:[^/]+\/sync|sync-all)$/.test(pathname)
      ) {
        manualSyncRequests += 1;
      }
    });

    await page.route('**/api/vm/sources/*/sync', async (route) => {
      if (failNextSync) {
        failNextSync = false;
        await route.abort('failed');
        return;
      }
      if (deferNextSync) {
        deferNextSync = false;
        signalSyncStarted();
        await syncResponseGate;
      }
      await route.continue();
    });

    await page.goto('/dashboard/virtual-machines/sources');
    await page.getByRole('button', { name: 'Add vCenter' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Add vCenter Source' });
    const createFields = createDialog.getByRole('textbox');
    await createFields.nth(0).fill(sourceName);
    await createFields.nth(1).fill(firstEndpoint);
    await createFields.nth(2).fill('svc-acceptance');
    await createFields.nth(3).fill('synthetic-acceptance-password');
    await createDialog.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(createDialog.getByText('Connection Verified', { exact: true })).toBeVisible();
    expect(manualSyncRequests).toBe(0);
    await createDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('vCenter source created', { exact: true })).toBeVisible();
    expect(manualSyncRequests).toBe(0);
    const sourceRow = page.getByRole('table').getByRole('row').filter({ hasText: sourceName });
    await expect(sourceRow.getByText(sourceName, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: `Edit ${sourceName}` }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit vCenter Source' });
    await expect(
      editDialog.getByText('Metadata-only change; saved credentials will be preserved', { exact: true }),
    ).toBeVisible();
    await editDialog.getByRole('textbox').nth(4).fill('Metadata-only update');
    await editDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('vCenter source updated', { exact: true }).last()).toBeVisible();
    expect(manualSyncRequests).toBe(0);

    await page.getByRole('link', { name: `View ${sourceName}` }).click();
    await expect(page).toHaveURL(/\/sources\/manage\/[0-9a-f-]+$/i);
    const syncButton = page.getByRole('button', { name: 'Sync this source' });
    await syncButton.click();
    await expect(
      page.getByRole('region', { name: 'Latest vCenter pull results' })
        .getByText('Could not synchronize this source. Retry or check the API connection.', { exact: true }),
    ).toBeVisible();

    deferNextSync = true;
    syncResponseGate = new Promise<void>((resolve) => {
      releaseSyncResponse = resolve;
    });
    syncStarted = new Promise<void>((resolve) => {
      signalSyncStarted = resolve;
    });
    try {
      await syncButton.click();
      await syncStarted;
      await expect(syncButton).toBeDisabled();
      expect(manualSyncRequests).toBe(2);
    } finally {
      releaseSyncResponse();
    }
    const singlePullResults = page.getByRole('region', { name: 'Latest vCenter pull results' });
    const singleSourceResult = singlePullResults.getByRole('group', { name: `${sourceName} pull completed` });
    await expect(singleSourceResult).toBeVisible();
    await expect(singleSourceResult.getByText(`Synced 2 VMs from ${sourceName}`, { exact: true })).toBeVisible();
    await expect(singleSourceResult.getByRole('definition')).toHaveCount(6);
    await expect(singleSourceResult.getByRole('definition').nth(0)).toHaveText('2');
    await expect(singleSourceResult.getByRole('definition').nth(2)).toHaveText('0');

    await page.getByRole('button', { name: 'Back to vCenter Sources' }).click();
    await expect(page).toHaveURL(/\/dashboard\/virtual-machines\/sources$/);
    await page.getByRole('button', { name: `Edit ${sourceName}` }).click();
    const connectionEditDialog = page.getByRole('dialog', { name: 'Edit vCenter Source' });
    await connectionEditDialog.getByRole('textbox').nth(1).fill(changedEndpoint);
    await connectionEditDialog.getByRole('textbox').nth(2).fill('svc-acceptance-new');
    await connectionEditDialog.getByRole('textbox').nth(3).fill('synthetic-acceptance-password-new');
    await expect(
      connectionEditDialog.getByText('Please test the connection with the current endpoint and credentials before saving', { exact: true }),
    ).toBeVisible();
    await connectionEditDialog.getByRole('button', { name: 'Test', exact: true }).click();
    await expect(connectionEditDialog.getByText('Connection Verified', { exact: true })).toBeVisible();
    await expect(connectionEditDialog.getByText('Ready to save', { exact: true })).toBeVisible();
    expect(manualSyncRequests).toBe(2);
    await connectionEditDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('vCenter source updated', { exact: true }).last()).toBeVisible();
    expect(manualSyncRequests).toBe(2);

    await page.getByRole('button', { name: `More actions for ${sourceName}` }).click();
    await page.getByRole('menuitem', { name: 'Sync' }).click();
    await expect(
      page.getByRole('region', { name: 'Latest vCenter pull results' })
        .getByRole('group', { name: `${sourceName} pull completed` })
        .getByText(`Synced 2 VMs from ${sourceName}`, { exact: true }),
    ).toBeVisible();
    expect(manualSyncRequests).toBe(3);

    await expect(
      sourceRow.getByRole('status', { name: 'Source health: Healthy' }),
    ).toBeVisible();
    await page.getByRole('button', { name: `More actions for ${sourceName}` }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    const archiveDialog = page.getByRole('dialog', { name: 'Archive Source' });
    await archiveDialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(sourceRow.getByText('Archived', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: `More actions for ${sourceName}` }).click();
    await page.getByRole('menuitem', { name: 'Restore' }).click();
    await expect(
      page
        .getByRole('row', { name: sourceName, exact: false })
        .getByRole('status', { name: 'Source health: Ready to sync' }),
    ).toBeVisible();
    expect(manualSyncRequests).toBe(3);

    await page.goto('/dashboard/audit-logs');
    await page.getByPlaceholder('Search logs by user, action, or details...').fill(sourceName);
    for (const action of ['Create Source', 'Update Source', 'Vcenter Sync', 'Archive Source', 'Restore Source']) {
      await expect(
        page.getByRole('table').getByText(action, { exact: true }).first(),
      ).toBeVisible();
    }
    await expect(
      page.getByRole('table').getByText('Update Source', { exact: true }),
    ).toHaveCount(2);
  });
});

test.describe('manual vCenter pull outcomes', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test('shows per-source results and failures after pulling active sources', async ({ page }) => {
    await page.route('**/api/vm/sources', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }

      await route.fulfill({
        json: [
          {
            id: 'source-prod',
            name: 'vcenter-prod',
            version: '8.0',
            endpoint: 'https://vcenter-prod.uat',
            hasCredential: true,
            vmCount: 100,
            status: 'HEALTHY',
            syncInterval: '15',
            lastSyncAt: null,
          },
          {
            id: 'source-uat',
            name: 'vcenter-uat',
            version: '8.0',
            endpoint: 'https://vcenter-uat.uat',
            hasCredential: true,
            vmCount: 100,
            status: 'READY_TO_SYNC',
            syncInterval: '30',
            lastSyncAt: null,
          },
        ],
      });
    });

    await page.route('**/api/vm/sources/sync-all', async (route) => {
      await route.fulfill({
        json: {
          success: false,
          message: 'Pulled 1 source; 1 source failed.',
          successCount: 1,
          failedCount: 1,
          staleCount: 0,
          sourceResults: [
            {
              sourceId: 'source-prod',
              sourceName: 'vcenter-prod',
              success: true,
              message: 'Pulled 1 source: vcenter-prod.',
              outcomes: {
                new: 1,
                changed: 2,
                unchanged: 95,
                missing: 1,
                returned: 1,
                incompleteDetails: 1,
              },
            },
            {
              sourceId: 'source-uat',
              sourceName: 'vcenter-uat',
              success: false,
              message: 'Connection to vcenter-uat failed. Retry the pull.',
              outcomes: {
                new: 0,
                changed: 0,
                unchanged: 0,
                missing: 0,
                returned: 0,
                incompleteDetails: 0,
              },
            },
          ],
        },
      });
    });

    await page.goto('/dashboard/virtual-machines/sources');
    await expect(
      page.getByRole('heading', { name: 'vCenter Connections', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Pull from all active sources' }).click();

    const results = page.getByRole('region', { name: 'Latest vCenter pull results' });
    await expect(results).toBeVisible();
    await expect(
      results.getByRole('group', { name: 'vcenter-prod pull completed' }),
    ).toBeVisible();
    await expect(
      results.getByRole('group', { name: 'vcenter-uat pull failed' }),
    ).toBeVisible();
    const productionOutcomes = results
      .getByRole('group', { name: 'vcenter-prod pull completed' })
      .getByRole('definition');
    await expect(productionOutcomes).toHaveCount(6);
    await expect(productionOutcomes.nth(0)).toHaveText('1');
    await expect(productionOutcomes.nth(1)).toHaveText('2');
    await expect(productionOutcomes.nth(3)).toHaveText('1');
    await expect(productionOutcomes.nth(4)).toHaveText('1');
    await expect(productionOutcomes.nth(5)).toHaveText('1');
    await expect(
      results.getByText('Connection to vcenter-uat failed. Retry the pull.', { exact: true }),
    ).toBeVisible();
  });
});

test.describe('vCenter pull permissions', () => {
  test.use({ storageState: 'playwright/.auth/viewer.json' });

  test('hides pull actions and rejects a direct source-pull request for Viewers', async ({ page }) => {
    const sourcesResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/vm/sources') &&
      response.request().method() === 'GET',
    );
    await page.goto('/dashboard/virtual-machines/sources');
    const sources = await (await sourcesResponse).json() as Array<{
      id: string;
      status: string;
    }>;

    await expect(
      page.getByRole('heading', { name: 'vCenter Connections', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Pull from all active sources' }),
    ).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Sync', exact: true })).toHaveCount(0);

    const activeSource = sources.find((source) => source.status !== 'ARCHIVED');
    expect(activeSource).toBeDefined();
    if (!activeSource) throw new Error('Expected a configured active vCenter source.');

    const response = await page.evaluate(async (sourceId) => {
      const result = await fetch(`/api/vm/sources/${sourceId}/sync`, {
        method: 'POST',
        credentials: 'include',
      });
      return result.status;
    }, activeSource.id);
    expect(response).toBe(403);
  });
});
