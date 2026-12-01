import { test, expect } from '@playwright/test';

test.describe('KB Document CRUD Operations', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test('should perform full CRUD operations on knowledge documents', async ({ page }) => {
    // Navigate to docs dashboard
    await page.goto('/dashboard/docs', { waitUntil: 'domcontentloaded' });
    const newDocButton = page.getByRole('button', { name: /New Document/i });
    await expect(newDocButton).toBeVisible();
    await newDocButton.click();

    // Verify redirects to /new
    await page.waitForURL('**/dashboard/docs/new', {
      timeout: 30000,
      waitUntil: 'domcontentloaded',
    });
    const titleInput = page.getByPlaceholder('e.g. How to configure the core switch...');
    await expect(titleInput).toBeVisible();

    // Trigger validations
    const publishButton = page.getByRole('button', { name: /Publish Document/i });
    await publishButton.click();
    await expect(page.getByRole('main').getByRole('alert').getByText('Add a title, choose a category, and write document content before saving.')).toBeVisible();

    // Fill form
    const uniqueTitle = `E2E CRUD Doc ${Date.now()}`;
    await titleInput.fill(uniqueTitle);

    // Select category dropdown
    const categorySelect = page.getByRole('combobox', { name: 'Category' });
    await categorySelect.click();

    // Choose "General"
    const generalOption = page.getByRole('option', { name: 'General' });
    await generalOption.click();

    // Fill Content (BlockNote Editor wrapped in kb-editor testid)
    const editor = page.getByTestId('kb-editor').getByRole('textbox');
    await expect(editor).toBeVisible({ timeout: 15000 });
    await editor.click();
    await page.keyboard.type('Initial content for the document.');

    // Save/Publish
    await publishButton.click();
    await expect(page.getByText('Document published')).toBeVisible();

    // Verify it exists in list/dashboard
    await page.goto('/dashboard/docs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'SysOps Knowledge Base' })).toBeVisible();

    // Search for the newly created document
    const searchInput = page.getByPlaceholder('Search knowledge base, manuals, or topics...');
    await searchInput.fill(uniqueTitle);
    await searchInput.fill(''); // Clear search so General category card is visible

    // Navigate to the Category where it exists
    const categoryCard = page.getByRole('heading', { name: 'General' });
    await categoryCard.scrollIntoViewIfNeeded();
    await categoryCard.click();

    // Click the title card
    const docLink = page.getByRole('link', { name: `Open ${uniqueTitle}` });
    await expect(docLink).toBeVisible();
    await Promise.all([
      page.waitForURL(/\/dashboard\/docs\/[^/]+$/, {
        timeout: 30000,
        waitUntil: 'domcontentloaded',
      }),
      docLink.click(),
    ]);

    // Verify detail view page
    await expect(
      page.getByRole('banner').getByRole('heading', { name: uniqueTitle, level: 1 }),
    ).toBeVisible({ timeout: 15000 });

    // Edit Document
    const editIconBtn = page.getByRole('button', { name: 'Edit Document' });
    await expect(editIconBtn).toBeVisible();
    await editIconBtn.click();

    // Edit form page
    const updatedTitle = `${uniqueTitle} - Updated`;
    const titleEditInput = page.getByPlaceholder('Enter title...');
    await expect(titleEditInput).toBeVisible();
    await titleEditInput.fill(updatedTitle);

    const editUrl = page.url();
    const backGuardDialog = page.waitForEvent('dialog');
    await page.evaluate(() => window.history.back());
    const backDialog = await backGuardDialog;
    await backDialog.dismiss();
    await expect(page).toHaveURL(editUrl);
    const saveChangesButton = page.getByRole('button', { name: /Save Changes/i });
    await saveChangesButton.click();

    // Wait for redirect back to details page (URL path ending with document ID)
    await page.waitForURL(/\/dashboard\/docs\/[^/]+$/, {
      timeout: 15000,
      waitUntil: 'domcontentloaded',
    });

    // Verify updated title on details page
    await expect(
      page.getByRole('banner').getByRole('heading', { name: updatedTitle, level: 1 }),
    ).toBeVisible();

    // The unsaved guard belongs to the editor. After saving and leaving it,
    // Browser Back must reach the prior category page without a stale guard.
    await page.evaluate(() => window.history.back());
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'General', level: 2 }),
    ).toBeVisible();
    await page.evaluate(() => window.history.forward());
    await expect(
      page.getByRole('banner').getByRole('heading', { name: updatedTitle, level: 1 }),
    ).toBeVisible();

    // Clean up / Delete Document
    // Dialog confirm needs to be handled via Page dialog event
    page.once('dialog', async (dialog) => await dialog.accept());

    const deleteButton = page.getByRole('button', { name: /Delete Document/i });
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();

    // Should redirect back to /docs dashboard
    await page.waitForURL('**/dashboard/docs', {
      timeout: 15000,
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', { name: 'SysOps Knowledge Base' })).toBeVisible();
  });

  test('releases the unsaved-navigation guard after discarding a document edit', async ({ page }) => {
    await page.goto('/dashboard/docs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'SysOps Knowledge Base' })).toBeVisible();

    const categoryCard = page.getByRole('heading', { name: 'General' });
    await categoryCard.scrollIntoViewIfNeeded();
    await categoryCard.click();

    const documentLink = page.getByRole('link', { name: 'Open Getting Started' });
    await expect(documentLink).toBeVisible();
    await Promise.all([
      page.waitForURL(/\/dashboard\/docs\/[^/]+$/, {
        timeout: 30000,
        waitUntil: 'domcontentloaded',
      }),
      documentLink.click(),
    ]);

    await page.getByRole('button', { name: 'Edit Document' }).click();
    const titleInput = page.getByPlaceholder('Enter title...');
    await titleInput.fill('Getting Started — draft to discard');
    const editUrl = page.url();

    const discardDialogPromise = page.waitForEvent('dialog');
    await page.evaluate(() => window.history.back());
    const discardDialog = await discardDialogPromise;
    await discardDialog.accept();

    await expect(page).not.toHaveURL(editUrl);
    await expect(
      page.getByRole('main').getByRole('heading', { name: 'General', level: 2 }),
    ).toBeVisible();

    const categoryUrl = page.url();
    await page.evaluate(() => window.history.back());
    await expect(page).not.toHaveURL(categoryUrl);
    await expect(page).not.toHaveURL(editUrl);
  });
});
