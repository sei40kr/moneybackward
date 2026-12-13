import { expect, type Page } from "@playwright/test";

/** Expects a password condition to read as a screen reader announces it: met (達成) or not (未達成). */
export async function expectCheck(page: Page, label: string, met: boolean) {
  await expect(
    page
      .getByRole("list", { name: "パスワードの条件" })
      .getByRole("listitem")
      .filter({ hasText: label }),
  ).toContainText(met ? "(達成)" : "(未達成)");
}
