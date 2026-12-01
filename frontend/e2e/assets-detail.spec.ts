import { test, expect } from "@playwright/test";

test.describe("Asset Detail Management", () => {
  test.use({ storageState: "playwright/.auth/admin.json" });

  test.beforeEach(async ({ page }) => {
    // Navigate to db-prod-01 details
    await page.goto("/dashboard/assets");
    const searchInput = page.getByPlaceholder("Search assets...");
    await expect(searchInput).toBeVisible({ timeout: 15000 });
    await searchInput.fill("db-prod-01");
    const assetRow = page.getByRole("row").filter({ hasText: "DEV-ASSET-001" });
    await expect(assetRow).toBeVisible({ timeout: 15000 });
    await assetRow.click();

    const credentialSection = page.getByText("Access Interfaces & Credentials");
    await expect(credentialSection).toBeVisible({ timeout: 25000 });
  });

  test("should display asset properties and breadcrumbs correctly", async ({
    page,
  }) => {
    await expect(
      page.getByRole("banner").getByRole("heading", { name: "db-prod-01" }),
    ).toBeVisible();
    await expect(page.getByText("Server", { exact: true })).toBeVisible();
    await expect(
      page.getByText("OS / Firmware Version", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Ubuntu 22.04 LTS", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("RAID", { exact: true })).toBeVisible();
    await expect(page.getByText("Firmware", { exact: true })).not.toBeVisible();
  });

  test("should manage notes on asset", async ({ page }) => {
    const noteContent = `Unique E2E Note - ${Date.now()}`;
    const textarea = page.getByPlaceholder(
      "Add operational notes... (Markdown supported)",
    );
    await textarea.fill(noteContent);

    const addNoteBtn = page.getByRole("button", { name: "Add Note" });
    await addNoteBtn.click();

    // Select the newly added note text paragraph in notes listing specifically and verify it is visible.
    const noteElement = page.getByText(noteContent);
    await expect(noteElement).toBeVisible();

    // Clean up if UI supports deletion (which it does via window.confirm)
    page.once("dialog", async (dialog) => {
      await dialog.accept();
    });

    const deleteBtn = page
      .getByRole("article")
      .filter({ hasText: noteContent })
      .getByRole("button", { name: "Delete Note" });

    await deleteBtn.click();
    await expect(noteElement).not.toBeVisible();
  });

  test("keeps completed attachments and retries only failed files", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await expect(page).toHaveURL(/\/dashboard\/assets\/[^/?#]+$/);
    const assetId = new URL(page.url()).pathname.split("/").pop();
    if (!assetId) throw new Error("Expected the asset detail route to include an asset ID.");
    const createdAttachmentIds = new Set<string>();
    let retryFileRequests = 0;

    await page.route("**/api/assets/*/attachments", async (route) => {
      const request = route.request();
      if (request.method() !== "POST") {
        await route.continue();
        return;
      }

      const body = (request.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1");
      const response = await route.fetch();
      if (!response.ok()) {
        await route.fulfill({ response });
        return;
      }
      const attachment = (await response.json()) as { id: string };
      createdAttachmentIds.add(attachment.id);

      if (body.includes("retry.txt")) {
        retryFileRequests += 1;
        if (retryFileRequests === 1) {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "Response lost after the server committed the upload" }),
          });
          return;
        }
      }
      await route.fulfill({ response });
    });

    try {
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload File" }).click();
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles([
        {
          name: "saved.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Saved during the first upload attempt."),
        },
        {
          name: "retry.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Retry this upload after the simulated outage."),
        },
      ]);

      const failedUploadNotice = page
        .getByRole("status")
        .filter({ hasText: "Completed uploads are already saved." });
      await expect(failedUploadNotice).toBeVisible();
      await expect(
        failedUploadNotice.getByText("1 attachment still need upload", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(failedUploadNotice.getByText("retry.txt", { exact: true })).toBeVisible();
      await expect(failedUploadNotice.getByText("saved.txt", { exact: true })).toHaveCount(0);
      await expect(page.getByText("saved.txt", { exact: true })).toHaveCount(1);

      await page.getByRole("button", { name: "Retry failed uploads" }).click();
      await expect(failedUploadNotice).toHaveCount(0);
      await expect(page.getByText("1 attachment still need upload", { exact: true })).toHaveCount(0);

      await page.reload();
      await expect(page.getByText("saved.txt", { exact: true })).toBeVisible();
      await expect(page.getByText("retry.txt", { exact: true })).toBeVisible();
      await expect(page.getByText("retry.txt", { exact: true })).toHaveCount(1);
    } finally {
      const origin = new URL(page.url()).origin;
      for (const attachmentId of createdAttachmentIds) {
        await page.request.delete(
          `${origin}/api/assets/${assetId}/attachments/${attachmentId}`,
        );
      }
    }
  });
});
