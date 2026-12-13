import { expect, type Page, test } from "@playwright/test";
import { demoUser } from "../src/adapters/memory/seed";

// A Connection's own page, /connections/{id}/: why its last sync failed, its settings and
// Credentials, and its deletion.

async function signIn(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page).toHaveURL(/\/connections\/$/);
}

const isPc = () => test.info().project.name === "pc";

/** Opens the Connection's page from its row on 接続. */
async function open(page: Page, name: string, pcLabel = "設定") {
  await page
    .getByRole("link", { name: `${name}の${isPc() ? pcLabel : "設定"}` })
    .click();
  await expect(page).toHaveURL(/\/connections\/[0-9A-Z]{26}\/$/);
  await expect(
    page.getByRole("heading", { name: isPc() ? name : "接続の設定" }),
  ).toBeVisible();
}

test("shows why the Credentials were rejected, and new ones resume the Connection with a sync", async ({
  page,
}) => {
  const password = "e2e-new-secret-password";
  await signIn(page);
  await open(page, "事業用", "認証情報を更新");

  await expect(page.getByText("認証エラー", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "ログイン情報が正しくないため、ログインできませんでした",
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/更新するまで自動取得を止めています/),
  ).toBeVisible();
  // Signing in again with rejected Credentials can lock the login.
  await expect(page.getByRole("button", { name: "再取得する" })).toHaveCount(0);

  const form = page.getByRole("region", { name: "ログイン情報" });
  const save = page.getByRole("button", { name: "保存", exact: true });
  // Nothing of the stored Credentials shows, not even masked.
  await expect(form.getByLabel("ログインID")).toHaveValue("");
  await expect(form.getByLabel("ログインパスワード")).toHaveValue("");
  await form.getByLabel("ログインID").fill("new-login-id");
  await expect(save).toBeDisabled();
  await form.getByLabel("ログインパスワード").fill(password);
  await save.click();

  await expect(
    page.getByText("ログイン情報を更新しました。取得を始めます。"),
  ).toBeVisible();
  await expect(form.getByLabel("ログインパスワード")).toHaveValue("");
  await expect(
    page.getByRole("heading", {
      name: "ログイン情報が正しくないため、ログインできませんでした",
    }),
  ).toHaveCount(0);
  // The sync it started ends in 2 seconds; the page reads the list every 3 while it runs.
  await expect(page.getByText(/最終取得 \d{4}\/\d{2}\/\d{2}/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("正常", { exact: true })).toBeVisible();

  const kept = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  expect(kept).not.toContain(password);
  expect(page.url()).not.toContain(password);
});

test("says the site changed, and 再取得する syncs again", async ({ page }) => {
  await signIn(page);
  await open(page, "貯蓄用");

  await expect(page.getByText("取得失敗", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "サイトの変更を検出したため、取得できませんでした",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "再取得する" }).click();
  await expect(page.getByText("正常", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByRole("heading", { name: /サイトの変更を検出/ }),
  ).toHaveCount(0);
});

test("a healthy Connection shows no failure", async ({ page }) => {
  await signIn(page);
  await open(page, "旅行用");
  await expect(page.getByText("正常", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "対応手順" })).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "ログイン情報" }),
  ).toBeVisible();
});

test("leads back to 接続", async ({ page }) => {
  await signIn(page);
  await open(page, "旅行用");
  await page
    .getByRole("link", { name: isPc() ? "接続一覧" : "接続一覧に戻る" })
    .click();
  await expect(page).toHaveURL(/\/connections\/$/);
});

test("says so for a Connection the User does not have", async ({ page }) => {
  await signIn(page);
  await page.goto("/connections/01ZZZZZZZZZZZZZZZZZZZZZZZZ/");
  await expect(
    page.getByText("この接続は見つかりませんでした。"),
  ).toBeVisible();
});

test("renames the Connection and sets when it syncs, leaving the Credentials as they are", async ({
  page,
}) => {
  await signIn(page);
  await open(page, "旅行用");
  const basic = page.getByRole("region", { name: "基本設定" });
  const save = page.getByRole("button", { name: "保存", exact: true });
  await expect(basic.getByLabel("取得時刻")).toHaveValue("");
  // Sent unchanged, it saves them again, which also moves the schedule to them.
  await save.click();
  await expect(page.getByText("設定を保存しました。")).toBeVisible();

  await basic.getByLabel("接続の名前").fill("国内旅行用");
  await basic.getByLabel("取得時刻").selectOption("21:00");
  await save.click();
  await expect(page.getByText("設定を保存しました。")).toBeVisible();
  await expect(page.getByText(/ログイン情報を更新しました/)).toHaveCount(0);

  await page.reload();
  await expect(basic.getByLabel("接続の名前")).toHaveValue("国内旅行用");
  await expect(basic.getByLabel("取得時刻")).toHaveValue("21:00");
  await page
    .getByRole("link", { name: isPc() ? "接続一覧" : "接続一覧に戻る" })
    .click();
  await expect(
    page.getByRole("link", { name: "国内旅行用の設定" }),
  ).toBeVisible();
});

test("deletes the Connection once the User confirms it", async ({ page }) => {
  await signIn(page);
  // Not 生活費用: its sync waits on a Challenge, and a running sync refuses deletion.
  await open(page, "貯蓄用");
  const remove = page.getByRole("button", { name: "接続を削除" });

  await remove.click();
  const dialog = page.getByRole("alertdialog", {
    name: "「貯蓄用」を削除しますか?",
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText(
      "連携アプリがすでに受け取ったデータは、取り消されません。",
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/connections\/[0-9A-Z]{26}\/$/);

  await remove.click();
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(page).toHaveURL(/\/connections\/$/);
  // Listed as deleting until the in-memory deletion ends 2 seconds later.
  const row = (
    isPc()
      ? page.getByRole("table").locator("tbody tr")
      : page.getByRole("main").getByRole("listitem")
  ).filter({ hasText: /^貯蓄用/ });
  await expect(row).toContainText("削除中");
  // Counted as neither needing the User nor 正常.
  await expect(
    page.getByRole("group", { name: "絞り込み" }).getByRole("button"),
  ).toHaveText(["すべて 6", "対応が必要 3", "正常 2"]);
  await expect(page.getByRole("button", { name: /^貯蓄用を/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "旅行用の設定" })).toBeVisible();
  await expect(page.getByRole("link", { name: "貯蓄用の設定" })).toHaveCount(
    0,
    { timeout: 15_000 },
  );
});

test("a Connection being deleted offers nothing but its deletion", async ({
  page,
}) => {
  await signIn(page);
  await open(page, "旧口座");
  const deletion = page.getByRole("region", {
    name: "接続を削除できませんでした",
  });
  await expect(deletion).toBeVisible();
  await expect(page.getByRole("region", { name: "基本設定" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "接続を削除" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "再取得する" })).toHaveCount(0);

  await deletion.getByRole("button", { name: "もう一度削除" }).click();
  await expect(
    page.getByRole("region", { name: "この接続を削除しています" }),
  ).toBeVisible();
});
