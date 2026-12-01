import { test, expect } from '@playwright/test';

test.describe('Knowledge Base List Features', () => {
  test.use({ storageState: 'playwright/.auth/admin.json' });

  test.beforeEach(async ({ page }) => {
    const recentDocumentsResponse = page.waitForResponse((response) =>
      response.url().includes('/knowledge-base/recent/documents') &&
      response.request().method() === 'GET' &&
      response.status() === 200,
    );
    await page.goto('/dashboard/docs');
    await recentDocumentsResponse;
    await expect(page.getByRole('heading', { name: 'Knowledge Base', exact: true })).toBeVisible();
  });

  test('should display article list and category chips', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Document Categories' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent Documents' })).toBeVisible();
    await expect(page.getByText('Total Documents')).toBeVisible();
    // Verify categories or empty state is visible without conditional blocks
    await expect(
      page.getByRole('heading', { name: 'General' })
        .or(page.getByRole('heading', { name: 'No Documentation Yet' }))
    ).toBeVisible();
  });

  test('should filter articles by search keyword', async ({ page }) => {
    const searchInput = page.getByPlaceholder('Search knowledge base, manuals, or topics...');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('nonexistent-kb-article-search-query-value');
    // Expect empty search state
    await expect(
      page.getByRole('heading', { name: 'No categories found for "nonexistent-kb-article-search-query-value"' })
    ).toBeVisible();
    await expect(
      page.getByText('No documents found for "nonexistent-kb-article-search-query-value"')
    ).toBeVisible();
  });
});
