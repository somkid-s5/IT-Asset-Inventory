import { expect, test, type BrowserContext } from "@playwright/test";

const ADMIN_STATE = "playwright/.auth/admin.json";
const API_BASE_URL = (
  process.env.PLAYWRIGHT_API_BASE_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "/api"
).replace(/\/$/, "");

function apiPath(path: string) {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test.describe("Role change session invalidation", () => {
  test.use({ storageState: ADMIN_STATE });

  test("signs out an active editor after an admin changes their role", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(60_000);
    const suffix = `${testInfo.workerIndex}-${Date.now().toString(36)}`;
    const username = `role-revoke-${suffix}`;
    const displayName = `Role Revocation ${suffix}`;
    const password = `RoleRevoke-${Date.now()}-Aa1`;
    let userId: string | undefined;
    let editorContext: BrowserContext | undefined;

    try {
      const createResponse = await page.request.post(apiPath("/users"), {
        data: { username, displayName, password, role: "EDITOR" },
      });
      const createdUser = (await createResponse.json()) as { id: string };
      userId = createdUser.id;

      editorContext = await browser.newContext({
        baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
        ignoreHTTPSErrors:
          process.env.PLAYWRIGHT_IGNORE_HTTPS_ERRORS === "true",
        storageState: { cookies: [], origins: [] },
      });
      const editorPage = await editorContext.newPage();
      await editorPage.goto("/login");
      await editorPage.getByLabel("Username").fill(username);
      await editorPage.getByLabel("Password").fill(password);
      await editorPage.getByRole("button", { name: "Sign In" }).click();
      await expect(editorPage).toHaveURL(/\/dashboard(?:\/|$)/, {
        timeout: 15_000,
      });

      await page.goto("/dashboard/users");
      await page.getByRole("textbox", { name: "Search users" }).fill(username);
      const userRow = page.getByRole("row", {
        name: new RegExp(escapeRegExp(displayName)),
      });
      await expect(userRow).toBeVisible();
      await userRow
        .getByRole("button", { name: `Actions for ${displayName}` })
        .click();
      await page.getByRole("menuitem", { name: "Change Role" }).click();

      const roleDialog = page.getByRole("dialog", { name: "Change Role" });
      await roleDialog.getByRole("combobox", { name: "Role" }).click();
      await page.getByRole("option", { name: "VIEWER", exact: true }).click();
      await roleDialog.getByRole("button", { name: "Save Role" }).click();
      await expect(page.getByText("Role updated", { exact: true })).toBeVisible();
      await expect(userRow).toHaveText(/VIEWER/);

      await editorPage.reload();
      await expect(editorPage).toHaveURL(/\/login\?returnTo=/, {
        timeout: 15_000,
      });
      await expect(editorPage.getByLabel("Username")).toBeVisible();
    } finally {
      try {
        if (userId) {
          await page.request.delete(apiPath(`/users/${userId}`));
        }
      } finally {
        await editorContext?.close().catch(() => undefined);
      }
    }
  });
});
