import { expect, type Page, test } from "@playwright/test";
import { demoUser } from "../src/adapters/memory/seed";
import { expectCheck } from "./checklist";
import { signOut } from "./session";

const NEW_PASSWORD = "another-long-password";

async function signIn(page: Page, password: string) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

async function openChangePassword(page: Page) {
  await signIn(page, demoUser.password);
  await page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "設定" })
    .click();
  // A phone lists the tabs' entries on 設定 itself.
  if (test.info().project.name === "pc") {
    const menu = page.getByRole("navigation", { name: "設定のメニュー" });
    await expect(menu.getByRole("link")).toHaveText(["アカウント"]);
  }
  await page.getByRole("link", { name: "パスワードを変更" }).click();
  await expect(
    page.getByRole("heading", { name: "パスワードを変更" }),
  ).toBeVisible();
}

const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });

test("changes the password and stays signed in on this device", async ({
  page,
}) => {
  await openChangePassword(page);

  const submit = page.getByRole("button", { name: "パスワードを変更" });

  await field(page, "現在のパスワード").fill(demoUser.password);
  await field(page, "新しいパスワード").fill(demoUser.password);
  await expectCheck(page, "現在のパスワードと異なる", false);
  await expectCheck(page, "12文字以上", true);
  await field(page, "新しいパスワード").fill("short");
  await expectCheck(page, "12文字以上", false);
  await field(page, "新しいパスワード").fill(NEW_PASSWORD);
  await expectCheck(page, "現在のパスワードと異なる", true);
  await expectCheck(page, "12文字以上", true);

  await field(page, "新しいパスワード(確認)").fill(NEW_PASSWORD);
  await submit.click();
  await expect(page.getByText("パスワードを変更しました。")).toBeVisible();

  // Still signed in here, and the new password is the one that works.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "パスワードを変更" }),
  ).toBeVisible();
  await signOut(page);
  await signIn(page, demoUser.password);
  await expect(
    page.getByRole("alert").filter({ hasText: "正しくありません" }),
  ).toBeVisible();
  await signIn(page, NEW_PASSWORD);
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

test("a wrong current password shows an error", async ({ page }) => {
  await openChangePassword(page);

  await field(page, "現在のパスワード").fill("not-the-password");
  await field(page, "新しいパスワード").fill(NEW_PASSWORD);
  await field(page, "新しいパスワード(確認)").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "パスワードを変更" }).click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "現在のパスワードが正しくありません。" }),
  ).toBeVisible();
});

test("キャンセル, or the back button on a phone, returns to 設定", async ({
  page,
}) => {
  await openChangePassword(page);
  const back = test.info().project.name === "pc" ? "キャンセル" : "設定に戻る";
  await page.getByRole("link", { name: back }).click();
  await expect(
    page.getByRole("link", { name: "パスワードを変更" }),
  ).toBeVisible();
});
