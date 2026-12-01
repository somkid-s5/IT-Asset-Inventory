import { expect, test } from "@playwright/test";

const ADMIN_STATE = "playwright/.auth/admin.json";
const API_BASE_URL = (
  process.env.PLAYWRIGHT_API_BASE_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "/api"
).replace(/\/$/, "");
const MARKER = "T16-DENSE-RELEASE";

function apiPath(path: string) {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

async function jsonResponse<T>(response: { json(): Promise<unknown> }) {
  return (await response.json()) as T;
}

test.describe("Ticket 16 dense-data release regression gate", () => {
  test.describe.configure({ mode: "serial" });
  test.use({ storageState: ADMIN_STATE });

  test("selects Asset, Database, and VM boundary records in the real Document editor", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const categoryResponse = await page.request.get(
      apiPath("/knowledge-base/categories"),
    );
    const categories =
      await jsonResponse<Array<{ id: string; name: string }>>(categoryResponse);
    const category = categories.find((item) => item.name === "General");
    const title = `${MARKER} persistence picker ${Date.now()}`;
    const createResponse = await page.request.post(
      apiPath("/knowledge-base/documents"),
      {
        data: {
          title,
          content: "Ticket 16 synthetic boundary document.",
          categoryId: category?.id,
        },
      },
    );
    const document = await jsonResponse<{ id: string }>(createResponse);

    try {
      await page.goto(`/dashboard/docs/${document.id}/edit`);
      await expect(
        page.getByRole("heading", { name: "Edit Document" }),
      ).toBeVisible();

      const selections = [
        ["Assets", "Search Assets", `${MARKER}-ASSET-201`],
        ["Databases", "Search Databases", `${MARKER}-DATABASE-201`],
        ["Virtual machines", "Search Virtual machines", `${MARKER}-VM-1001`],
      ] as const;
      for (const [groupName, inputName, recordLabel] of selections) {
        const group = page.getByRole("group", { name: groupName });
        await group.getByRole("textbox", { name: inputName }).fill(recordLabel);
        const checkbox = group.getByRole("checkbox", {
          name: `Select ${recordLabel}`,
        });
        await expect(checkbox).toBeVisible();
        await checkbox.check();
      }

      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(page).toHaveURL(
        new RegExp(`/dashboard/docs/${document.id}$`),
        { timeout: 15_000 },
      );
      await expect(
        page.getByRole("heading", { name: "Related inventory" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(`${MARKER}-ASSET-201`) }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${MARKER}-DATABASE-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(`${MARKER}-VM-1001`) }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Related inventory" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(`${MARKER}-ASSET-201`) }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: new RegExp(`${MARKER}-DATABASE-201`),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(`${MARKER}-VM-1001`) }),
      ).toBeVisible();
    } finally {
      await page.request.delete(apiPath(`/knowledge-base/documents/${document.id}`));
    }
  });

  test("opens all hosted Databases from Asset and VM detail pages", async ({ page }) => {
    test.setTimeout(120_000);

    const assetLabel = `${MARKER}-ASSET-001`;
    const vmLabel = `${MARKER}-VM-0001`;
    const hostedAssetDatabaseNames = Array.from({ length: 30 }, (_, index) =>
      `${MARKER}-DATABASE-${String(index + 1).padStart(3, "0")}`,
    );
    const hostedVmDatabaseNames = Array.from({ length: 30 }, (_, index) =>
      `${MARKER}-DATABASE-${String(index + 31).padStart(3, "0")}`,
    );
    const hosts = [
      {
        kind: "hostAssetId",
        label: assetLabel,
        listPath: "/dashboard/assets",
        searchPlaceholder: "Search assets...",
        detailPath: /\/dashboard\/assets\/[^/?#]+$/,
        databaseNames: hostedAssetDatabaseNames,
      },
      {
        kind: "hostVmId",
        label: vmLabel,
        listPath: "/dashboard/virtual-machines?view=ACTIVE",
        searchPlaceholder: "Search VM name, IP, host...",
        detailPath: /\/dashboard\/virtual-machines\/[^/?#]+$/,
        databaseNames: hostedVmDatabaseNames,
      },
    ] as const;

    for (const host of hosts) {
      await page.goto(host.listPath);
      const searchInput = page.getByPlaceholder(host.searchPlaceholder);
      await expect(searchInput).toBeVisible();
      await searchInput.fill(host.label);
      if (host.kind === "hostAssetId") {
        await page.getByRole("row").filter({ hasText: host.label }).click();
      } else {
        await page.getByRole("button", { name: host.label, exact: true }).click();
      }
      await expect(page).toHaveURL(host.detailPath);

      const allDatabasesLink = page.getByRole("link", {
        name: "View all 30 hosted databases",
      });
      await expect(allDatabasesLink).toBeVisible();
      await allDatabasesLink.click();

      await expect(page).toHaveURL((url) =>
        url.pathname === "/dashboard/databases" &&
        url.searchParams.has(host.kind) &&
        url.searchParams.get("hostLabel") === host.label,
      );
      await expect(
        page.getByRole("status").filter({
          hasText: `Showing databases hosted by ${host.label}.`,
        }),
      ).toBeVisible();
      await expect(page.getByText("Total 30 items", { exact: true })).toBeVisible();
      await page.getByRole("combobox", { name: "Rows per page" }).selectOption("50");
      for (const databaseName of host.databaseNames) {
        await expect(
          page.getByRole("table").getByRole("link", {
            name: `View details for ${databaseName}`,
            exact: true,
          }),
        ).toBeVisible();
      }
    }
  });
});
