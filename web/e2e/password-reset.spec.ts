import { expect, type Page, test } from "@playwright/test";
import { demoUser } from "../src/adapters/memory/seed";
import { emailedCode } from "./mail";
import { expectCheck } from "./checklist";
import { signOut } from "./session";

const NEW_PASSWORD = "a-brand-new-password";

async function requestReset(page: Page, email: string) {
  await page.goto("/login/");
  await page.getByRole("link", { name: "パスワードを忘れた場合" }).click();
  await expect(
    page.getByRole("heading", { name: "パスワードをリセット" }),
  ).toBeVisible();
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByRole("button", { name: "リセット用のリンクを送る" }).click();
}

test("resets a forgotten password from the emailed link and signs in", async ({
  page,
}) => {
  await requestReset(page, demoUser.email);
  await expect(
    page.getByText("受け付けました。メールをご確認ください。"),
  ).toBeVisible();

  const code = await emailedCode(page, demoUser.email);
  await page.goto(
    `/password/new/?email=${encodeURIComponent(demoUser.email)}&code=${code}`,
  );
  await expect(
    page.getByText(`${demoUser.email} のパスワードを設定します。`),
  ).toBeVisible();
  // The code is not left in the address bar or the history.
  await expect(page).toHaveURL(/\/password\/new\/$/);

  const field = page.getByLabel("新しいパスワード", { exact: true });
  const button = page.getByRole("button", { name: "設定してログイン" });

  await expectCheck(page, "12文字以上", false);
  await field.fill("short");
  await expectCheck(page, "12文字以上", false);
  await expectCheck(page, "メールアドレスと同じではない", true);
  await field.fill(demoUser.email);
  await expectCheck(page, "メールアドレスと同じではない", false);
  await field.fill(NEW_PASSWORD);
  await expectCheck(page, "12文字以上", true);
  await expectCheck(page, "メールアドレスと同じではない", true);

  await expect(button).toBeDisabled();
  await page.getByLabel("新しいパスワード(確認)").fill(NEW_PASSWORD);
  await expect(button).toBeEnabled();
  await button.click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();

  // The new password is the one that works from now on.
  await signOut(page);
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "正しくありません" }),
  ).toBeVisible();
});

test("an address that is not registered looks the same", async ({ page }) => {
  await requestReset(page, "nobody@example.com");
  await expect(
    page.getByText("受け付けました。メールをご確認ください。"),
  ).toBeVisible();
  expect(await emailedCode(page, "nobody@example.com")).toBeUndefined();
});

test("a wrong code is refused", async ({ page }) => {
  await requestReset(page, demoUser.email);
  await page.goto(
    `/password/new/?email=${encodeURIComponent(demoUser.email)}&code=000000`,
  );
  await page.getByLabel("新しいパスワード", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("新しいパスワード(確認)").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "設定してログイン" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "有効期限" }),
  ).toBeVisible();
});
