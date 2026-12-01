import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";

const ADMIN_STATE = "playwright/.auth/admin.json";
const API_BASE_URL = (
  process.env.PLAYWRIGHT_API_BASE_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "/api"
).replace(/\/$/, "");
const DENSE_MARKER = "T16-DENSE-RELEASE";

type Category = { id: string; name: string };

function apiPath(path: string) {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function expectJson<T>(
  response: { json(): Promise<unknown> },
) {
  return (await response.json()) as T;
}

async function createArchivedAsset(request: APIRequestContext, runId: string) {
  const assetName = `T11 archived document asset ${runId}`;
  const assetId = `T11-ARCHIVED-${runId}`;
  const created = await expectJson<{ id: string }>(
    await request.post(apiPath("/assets"), {
      data: {
        name: assetName,
        assetId,
        type: "SERVER",
        status: "ACTIVE",
        location: "Ticket 11 acceptance fixture",
        owner: "Ticket 11 acceptance",
      },
    }),
  );
  return { id: created.id, name: assetName, assetId };
}

async function createDocument(
  request: APIRequestContext,
  categoryId: string,
  assetId: string,
  runId: string,
) {
  return expectJson<{ id: string }>(
    await request.post(apiPath("/knowledge-base/documents"), {
      data: {
        title: `T11 persisted document relations ${runId}`,
        content: "# Ticket 11\n\nPersistence-backed relation picker acceptance.",
        categoryId,
        assetIds: [assetId],
      },
    }),
  );
}

async function searchAndSelect(
  page: Page,
  groupName: string,
  searchLabel: string,
  recordLabel: string,
) {
  const group = page.getByRole("group", { name: groupName });
  await group.getByRole("textbox", { name: searchLabel }).fill(recordLabel);
  const checkbox = group.getByRole("checkbox", {
    name: `Select ${recordLabel}`,
  });
  await expect(checkbox).toBeVisible({ timeout: 20_000 });
  await checkbox.check();
}

async function assertReverseNavigation(
  page: Page,
  documentId: string,
  documentTitle: string,
  linkName: RegExp,
  detailUrl: RegExp,
) {
  await page.getByRole("link", { name: linkName }).click();
  await expect(page).toHaveURL(detailUrl, { timeout: 20_000 });
  await expect(
    page.getByRole("link", { name: documentTitle, exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await page.goto(`/dashboard/docs/${documentId}`);
  await expect(
    page.getByRole("heading", { name: "Related inventory" }),
  ).toBeVisible({ timeout: 20_000 });
}

test.describe("Ticket 11 document relation search", () => {
  test.describe.configure({ mode: "serial" });
  test.use({ storageState: ADMIN_STATE });

  test("persists full relation search, lifecycle history, retry, and reverse navigation", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);

    const runId = `${Date.now().toString(36)}-${test.info().workerIndex}`;
    const request = page.request;
    let documentId: string | undefined;
    let archivedAssetId: string | undefined;
    let archivedAssetIsArchived = false;
    let publicContext: Awaited<ReturnType<Browser["newContext"]>> | undefined;

    try {
      const categories = await expectJson<Category[]>(
        await request.get(apiPath("/knowledge-base/categories")),
      );
      const category = categories.find((item) => item.name === "General");

      const archivedAsset = await createArchivedAsset(request, runId);
      archivedAssetId = archivedAsset.id;
      const document = await createDocument(
        request,
        category?.id ?? "",
        archivedAsset.id,
        runId,
      );
      documentId = document.id;
      const documentTitle = `T11 persisted document relations ${runId}`;

      await expectJson<Record<string, unknown>>(
        await request.patch(apiPath(`/assets/${archivedAsset.id}/archive`)),
      );
      archivedAssetIsArchived = true;

      const transientQuery = `T11 transient relation failure ${runId}`;
      let failTransientQuery = true;
      await page.route("**/relation-options**", async (route) => {
        const url = new URL(route.request().url());
        if (
          route.request().method() === "GET" &&
          url.pathname.endsWith("/relation-options") &&
          url.searchParams.get("kind") === "databases" &&
          url.searchParams.get("q") === transientQuery &&
          failTransientQuery
        ) {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "controlled Ticket 11 retry" }),
          });
          return;
        }
        await route.continue();
      });

      await page.goto(`/dashboard/docs/${document.id}/edit`);
      await expect(
        page.getByRole("heading", { name: "Edit Document" }),
      ).toBeVisible({ timeout: 20_000 });

      const archivedGroup = page.getByRole("group", { name: "Assets" });
      const archivedCheckbox = archivedGroup.getByRole("checkbox", {
        name: `Select ${archivedAsset.name} (Archived)`,
      });
      await expect(archivedCheckbox).toBeVisible({ timeout: 20_000 });
      await expect(
        archivedGroup.getByText("Archived", { exact: true }),
      ).toBeVisible();

      await searchAndSelect(
        page,
        "Applications",
        "Search Applications",
        "Treasury Registry",
      );
      await searchAndSelect(
        page,
        "Assets",
        "Search Assets",
        `${DENSE_MARKER}-ASSET-201`,
      );
      await searchAndSelect(
        page,
        "Virtual machines",
        "Search Virtual machines",
        `${DENSE_MARKER}-VM-1001`,
      );

      await archivedGroup
        .getByRole("textbox", { name: "Search Assets" })
        .fill("");
      await archivedGroup
        .getByRole("textbox", { name: "Search Assets" })
        .fill(`T11 no-match history ${runId}`);
      await expect(
        archivedGroup.getByText("No matching assets.", { exact: true }),
      ).toHaveCount(0);

      const databaseGroup = page.getByRole("group", { name: "Databases" });
      await databaseGroup
        .getByRole("textbox", { name: "Search Databases" })
        .fill(transientQuery);
      const databaseError = databaseGroup.getByRole("alert");
      await expect(databaseError).toBeVisible({ timeout: 20_000 });
      await expect(databaseError).toHaveText(/Inventory unavailable/);
      await expect(
        databaseGroup.getByText("No matching databases.", { exact: true }),
      ).toHaveCount(0);
      failTransientQuery = false;
      await databaseError.getByRole("button", { name: "Retry" }).click();
      await expect(databaseError).toHaveCount(0);
      await expect(
        databaseGroup.getByRole("heading", { name: "No matching records" }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        databaseGroup.getByText(
          "No inventory records match the current search or filters.",
          { exact: true },
        ),
      ).toBeVisible();
      await searchAndSelect(
        page,
        "Databases",
        "Search Databases",
        `${DENSE_MARKER}-DATABASE-201`,
      );

      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(page).toHaveURL(
        new RegExp(`/dashboard/docs/${document.id}$`),
        { timeout: 20_000 },
      );

      await expect(
        page.getByRole("heading", { name: "Related inventory" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: /Treasury Registry/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-ASSET-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-VM-1001`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-DATABASE-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(escapeRegExp(archivedAsset.name)) }),
      ).toBeVisible();

      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Related inventory" }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        page.getByRole("link", { name: /Treasury Registry/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-ASSET-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-VM-1001`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${escapeRegExp(DENSE_MARKER)}-DATABASE-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(escapeRegExp(archivedAsset.name)) }),
      ).toBeVisible();

      await assertReverseNavigation(
        page,
        document.id,
        documentTitle,
        /Treasury Registry/,
        /\/dashboard\/applications\/[^/?#]+$/,
      );
      await assertReverseNavigation(
        page,
        document.id,
        documentTitle,
        new RegExp(`${escapeRegExp(archivedAsset.name)}`),
        new RegExp(`/dashboard/assets/${escapeRegExp(archivedAsset.id)}$`),
      );
      await assertReverseNavigation(
        page,
        document.id,
        documentTitle,
        new RegExp(`${escapeRegExp(DENSE_MARKER)}-ASSET-201`),
        /\/dashboard\/assets\/[a-f0-9-]+$/i,
      );
      await assertReverseNavigation(
        page,
        document.id,
        documentTitle,
        new RegExp(`${escapeRegExp(DENSE_MARKER)}-VM-1001`),
        /\/dashboard\/virtual-machines\/[a-f0-9-]+$/i,
      );
      await assertReverseNavigation(
        page,
        document.id,
        documentTitle,
        new RegExp(`${escapeRegExp(DENSE_MARKER)}-DATABASE-201`),
        /\/dashboard\/databases\/[a-f0-9-]+$/i,
      );

      const origin = new URL(page.url()).origin;
      publicContext = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        ignoreHTTPSErrors: process.env.PLAYWRIGHT_IGNORE_HTTPS_ERRORS === "true",
      });
      const publicPage = await publicContext.newPage();
      await publicPage.goto(`${origin}/docs/${document.id}`);
      await expect(
        publicPage.getByRole("heading", { name: documentTitle }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        publicPage.getByText("Shared Knowledge Document", { exact: true }),
      ).toBeVisible();
      await expect(
        publicPage.getByText("Related inventory", { exact: true }),
      ).toHaveCount(0);
    } finally {
      await publicContext?.close();
      if (documentId) {
        await request.delete(apiPath(`/knowledge-base/documents/${documentId}`));
      }
      // createArchivedAsset already archived this fixture before it was linked;
      // leaving it archived keeps it out of later relation-picker results.
      if (archivedAssetId && !archivedAssetIsArchived) {
        await request.patch(apiPath(`/assets/${archivedAssetId}/archive`));
      }
    }
  });
});
