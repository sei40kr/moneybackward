import { expect, type Page, test } from "@playwright/test";
import { invitedUser, demoUser as user } from "../src/adapters/memory/seed";
import { expectCheck } from "./checklist";
import { signOut } from "./session";

async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

async function signIn(page: Page, password: string, email = user.email) {
  await page.goto("/login/");
  await fillSignIn(page, email, password);
}

test("shows the password typed, and hides it again", async ({ page }) => {
  await page.goto("/login/");
  const password = page.getByLabel("パスワード", { exact: true });
  await password.fill("secret-password");
  await expect(password).toHaveAttribute("type", "password");

  await page.getByRole("button", { name: "パスワードを表示" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("secret-password");

  await page.getByRole("button", { name: "パスワードを隠す" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("signs in with the seed User, sees the shell and signs out", async ({
  page,
}) => {
  await signIn(page, user.password);

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "メインメニュー" });
  await expect(nav.getByRole("link")).toHaveText(["接続", "明細", "設定"]);

  await nav.getByRole("link", { name: "明細" }).click();
  await expect(page.getByRole("heading", { name: "明細" })).toBeVisible();

  await nav.getByRole("link", { name: "設定" }).click();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
});

test("the demo button signs in as the demo User in one click", async ({
  page,
}) => {
  await page.goto("/login/");
  await page.getByRole("button", { name: "デモユーザーでログイン" }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

test("a wrong password shows an error that does not name a field", async ({
  page,
}) => {
  await signIn(page, "not-the-password");

  // Next's route announcer is also an alert, so match by text.
  await expect(
    page.getByRole("alert").filter({
      hasText: "メールアドレスまたはパスワードが正しくありません。",
    }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
});

test("a signed-out User visiting an app page lands on ログイン", async ({
  page,
}) => {
  await page.goto("/settings/");
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
});

test("a User on a temporary password sets their own and lands signed in", async ({
  page,
}) => {
  const newPassword = "my-own-long-password";
  await signIn(page, invitedUser.password, invitedUser.email);

  await expect(
    page.getByRole("heading", { name: "新しいパスワードを設定" }),
  ).toBeVisible();
  const button = page.getByRole("button", { name: "設定してログイン" });
  const field = page.getByLabel("新しいパスワード", { exact: true });

  await field.fill(invitedUser.email);
  await expectCheck(page, "12文字以上", true);
  await expectCheck(page, "メールアドレスと同じではない", false);
  await field.fill("short");
  await expectCheck(page, "12文字以上", false);
  await expectCheck(page, "メールアドレスと同じではない", true);
  await field.fill(newPassword);
  await expectCheck(page, "12文字以上", true);
  await expect(button).toBeDisabled();
  await page.getByLabel("新しいパスワード(確認)").fill(newPassword);
  await button.click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();

  // The temporary password no longer works; the new one does.
  await signOut(page);
  await fillSignIn(page, invitedUser.email, invitedUser.password);
  await expect(
    page.getByRole("alert").filter({ hasText: "正しくありません" }),
  ).toBeVisible();
  await fillSignIn(page, invitedUser.email, newPassword);
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

test("a User setting their first password can go back to ログイン", async ({
  page,
}) => {
  await signIn(page, invitedUser.password, invitedUser.email);
  await expect(
    page.getByRole("heading", { name: "新しいパスワードを設定" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "ログインに戻る" }).click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await expect(page.getByLabel("パスワード", { exact: true })).toHaveValue("");

  // Signing in again leads to the same step.
  await fillSignIn(page, invitedUser.email, invitedUser.password);
  await expect(
    page.getByRole("heading", { name: "新しいパスワードを設定" }),
  ).toBeVisible();
});
