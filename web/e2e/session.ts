import { expect, type Page } from "@playwright/test";

/** ログアウト is on 設定. */
export async function signOut(page: Page) {
  await page.goto("/settings/");
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
}
