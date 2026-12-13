import { expect, type Page, test } from "@playwright/test";
import { demoUser, invitedUser } from "../src/adapters/memory/seed";
import { MEMORY_KEY } from "../src/adapters/memory/state";

async function signIn(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
  await expect(page).toHaveURL(/\/connections\/$/);
}

test("sends / to 接続", async ({ page }) => {
  await signIn(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/connections\/$/);
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

/** Each Connection on 接続: a row of the table on a PC, an item of the list on a phone. */
const connections = (page: Page) =>
  test.info().project.name === "pc"
    ? page.getByRole("table").locator("tbody tr")
    : page.getByRole("main").getByRole("listitem");

const isPc = () => test.info().project.name === "pc";

/** A row's text starts with the Connection's name; the Institution's may follow it. */
const row = (page: Page, name: string) =>
  connections(page).filter({ hasText: new RegExp(`^${name}`) });

const filter = (page: Page, name: string) =>
  page.getByRole("group", { name: "絞り込み" }).getByRole("button", { name });

async function openAddConnection(page: Page) {
  await page.getByRole("link", { name: "接続を追加" }).click();
  await expect(page.getByRole("heading", { name: "接続を追加" })).toBeVisible();
}

test("lists the Connections, the ones that need the User first, and filters them", async ({
  page,
}) => {
  await signIn(page);

  await expect(
    page.getByRole("group", { name: "絞り込み" }).getByRole("button"),
  ).toHaveText(["すべて 6", "対応が必要 4", "正常 2"]);
  await expect(filter(page, "すべて")).toHaveAttribute("aria-pressed", "true");
  await expect(connections(page)).toContainText([
    "生活費用",
    "事業用",
    "旧口座",
    "貯蓄用",
    "デモ銀行",
    "旅行用",
  ]);
  const row = (name: string) =>
    connections(page).filter({ hasText: new RegExp(`^${name}`) });
  await expect(row("生活費用")).toContainText("OTP待ち");
  await expect(row("事業用")).toContainText("認証エラー");
  await expect(row("事業用")).toContainText("パスワード更新まで停止中");
  await expect(row("貯蓄用")).toContainText("取得失敗");
  await expect(row("貯蓄用")).toContainText("サイトの変更を検出");
  await expect(row("デモ銀行")).toContainText("1時間前");
  await expect(row("旅行用")).toContainText("正常");
  await expect(row("旧口座")).toContainText("削除に失敗");
  if (isPc()) {
    await expect(row("旅行用")).toContainText("最終 —");
    // The first two Accounts' names, and how many more.
    await expect(row("デモ銀行")).toContainText("普通預金、定期預金 ほか1");
    await expect(row("生活費用")).toContainText("デモ銀行 · デモカード");
    await expect(row("デモ銀行")).toContainText("次回 23時間後");
    await expect(row("貯蓄用")).toContainText("次回 23時間後");
    // A sync waits for the User's answer; a paused one has no schedule.
    await expect(row("生活費用")).toContainText("次回 —");
    await expect(row("事業用")).toContainText("次回 停止中");
  } else {
    await expect(row("デモ銀行")).toContainText("3口座 · 1時間前");
    await expect(row("生活費用")).toContainText("デモ銀行 · 1枚 · 1日前");
  }
  await expect(
    page.getByRole("button", { name: "デモ銀行を今すぐ取得" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "貯蓄用を再取得" }),
  ).toBeVisible();
  // Nothing to sync while a Challenge waits, nor until the Credentials are updated.
  await expect(page.getByRole("button", { name: /^生活費用を/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: /^事業用を/ })).toHaveCount(0);
  // Nor once the User deleted it.
  await expect(page.getByRole("button", { name: /^旧口座を/ })).toHaveCount(0);

  await filter(page, "対応が必要").click();
  await expect(filter(page, "対応が必要")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(connections(page)).toContainText([
    "生活費用",
    "事業用",
    "旧口座",
    "貯蓄用",
  ]);
  await expect(connections(page)).toHaveCount(4);

  await filter(page, "正常").click();
  await expect(connections(page)).toContainText(["デモ銀行", "旅行用"]);
  await expect(connections(page)).toHaveCount(2);
});

test("anywhere on a row opens its Connection's page", async ({ page }) => {
  await signIn(page);
  const travel = row(page, "旅行用");
  const name = travel.getByText("旅行用", { exact: true });
  await (isPc() ? name.click() : name.tap());
  await expect(page).toHaveURL(/\/connections\/01M6YSNJ00TNY17ZXF27WWAS4B\/$/);

  // The row's corner, well outside its name.
  await page.goBack();
  const corner = { position: { x: 4, y: 4 } };
  await (isPc() ? travel.click(corner) : travel.tap(corner));
  await expect(page).toHaveURL(/\/connections\/01M6YSNJ00TNY17ZXF27WWAS4B\/$/);
});

test("adds a Connection, which then shows on 接続, and keeps no credentials", async ({
  page,
}) => {
  const loginId = "family-login-id";
  const password = "family-secret-password";
  await signIn(page);
  await openAddConnection(page);

  if (test.info().project.name === "phone") {
    // A phone shows the Institution picked and the form; 変更 lists the Institutions.
    await page.getByRole("button", { name: "金融機関を変更" }).click();
  }
  const demo = page.getByRole("radio", { name: /デモ銀行/ });
  await expect(demo).toBeChecked();
  await expect(
    page.getByText("接続済み 6件").filter({ visible: true }),
  ).toBeVisible();
  // The radio itself is visually hidden; a User clicks its row.
  await page.locator("label").filter({ has: demo }).click();

  const save = page.getByRole("button", { name: "保存して最初の取得を始める" });
  await page.getByLabel("接続の名前").fill("家族用");
  await expect(save).toBeDisabled();
  await page.getByLabel("ログインID").fill(loginId);
  await page.getByLabel("ログインパスワード").fill(password);
  await expect(page.getByLabel("ログインパスワード")).toHaveAttribute(
    "type",
    "password",
  );
  await save.click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
  await expect(filter(page, "すべて")).toHaveText("すべて 7");
  const added = connections(page).filter({ hasText: "家族用" });
  await expect(added).toContainText("正常");
  await expect(added).toContainText("デモ銀行");

  const kept = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  expect(kept).not.toContain(loginId);
  expect(kept).not.toContain(password);
  expect(page.url()).not.toContain(password);

  // The form starts empty again.
  await openAddConnection(page);
  await expect(page.getByLabel("ログインID")).toHaveValue("");
  await expect(
    page.getByText("接続済み 7件").filter({ visible: true }),
  ).toBeVisible();
});

test("a blank name takes the Institution's", async ({ page }) => {
  await signIn(page);
  await openAddConnection(page);
  await page.getByLabel("ログインID").fill("another-id");
  await page.getByLabel("ログインパスワード").fill("another-password");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();

  await expect(filter(page, "すべて")).toHaveText("すべて 7");
  await expect(connections(page).filter({ hasText: /^デモ銀行/ })).toHaveCount(
    2,
  );
});

test("asks for the fields of the Sign-in Method picked, on adding and on replacing the Credentials", async ({
  page,
}) => {
  await signIn(page);
  await openAddConnection(page);
  if (!isPc())
    await page.getByRole("button", { name: "金融機関を変更" }).click();
  const smbc = page.getByRole("radio", { name: /三井住友銀行/ });
  await page.locator("label").filter({ has: smbc }).click();

  // The bank's first way is picked; a field both ways ask for keeps what was typed.
  const method = (name: string) =>
    page.getByRole("radio", { name, exact: true });
  // The way's radio has a label like the field's.
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  await expect(method("店番号・口座番号")).toBeChecked();
  await expect(field("店番号")).toBeVisible();
  await field("店番号").fill("001");
  await page.getByLabel("ログイン暗証").fill("smbc-secret");
  await page
    .locator("label")
    .filter({ has: method("契約者番号") })
    .click();
  await expect(field("店番号")).toHaveCount(0);
  await expect(page.getByLabel("ログイン暗証")).toHaveValue("smbc-secret");
  await field("契約者番号").fill("1234567890");
  await page.getByLabel("接続の名前").fill("契約者番号で");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();

  await expect(filter(page, "すべて")).toHaveText("すべて 7");
  // New Credentials wait for the first sync to end.
  await expect(
    page.getByRole("button", { name: "契約者番号でを取得中" }),
  ).toHaveCount(0);
  await row(page, "契約者番号で").click();
  await expect(
    page.getByRole("heading", { name: isPc() ? "契約者番号で" : "接続の設定" }),
  ).toBeVisible();
  // The stored way is never shown: the form starts at the bank's first.
  await expect(method("店番号・口座番号")).toBeChecked();
  await page
    .locator("label")
    .filter({ has: method("契約者番号") })
    .click();
  await field("契約者番号").fill("1234567890");
  await page.getByLabel("ログイン暗証").fill("smbc-new-secret");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByText("ログイン情報を更新しました。取得を始めます。"),
  ).toBeVisible();
});

test("too long a name or credential is refused before sending", async ({
  page,
}) => {
  await signIn(page);
  await openAddConnection(page);
  const save = page.getByRole("button", { name: "保存して最初の取得を始める" });
  await page.getByLabel("ログインID").fill("an-id");
  await page.getByLabel("ログインパスワード").fill("a-password");
  await expect(save).toBeEnabled();

  // Counted in characters, as the server counts them: 50 emoji are 100 UTF-16 code units.
  await page.getByLabel("接続の名前").fill("💴".repeat(50));
  await expect(save).toBeEnabled();
  await page.getByLabel("接続の名前").fill("💴".repeat(51));
  await expect(page.getByText("50文字以内で入力してください。")).toBeVisible();
  await expect(page.getByLabel("接続の名前")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(save).toBeDisabled();
  await page.getByLabel("接続の名前").fill("");

  await page.getByLabel("ログインパスワード").fill("x".repeat(257));
  await expect(page.getByText("256文字以内で入力してください。")).toBeVisible();
  await expect(save).toBeDisabled();
});

test("a refusal from the server shows in the form", async ({ page }) => {
  await signIn(page);
  await openAddConnection(page);
  // The Institution stops being offered after the form loaded it.
  await page.evaluate((key) => {
    const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    state.institutions = [];
    sessionStorage.setItem(key, JSON.stringify(state));
  }, MEMORY_KEY);
  await page.getByLabel("ログインID").fill("an-id");
  await page.getByLabel("ログインパスワード").fill("a-password");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "この金融機関は追加できなくなりました" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "接続を追加" })).toBeVisible();
});

test("a User with no Connections is told how to start", async ({ page }) => {
  const newPassword = "my-own-long-password";
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(invitedUser.email);
  await page
    .getByLabel("パスワード", { exact: true })
    .fill(invitedUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await page.getByLabel("新しいパスワード", { exact: true }).fill(newPassword);
  await page.getByLabel("新しいパスワード(確認)").fill(newPassword);
  await page.getByRole("button", { name: "設定してログイン" }).click();

  await expect(page.getByText("まだ接続がありません")).toBeVisible();
  await expect(page.getByRole("group", { name: "絞り込み" })).toHaveCount(0);
});

test("今すぐ取得 and 再取得 start a sync, and the row shows its end", async ({
  page,
}) => {
  await signIn(page);
  // An in-memory sync takes 2 seconds, and the list is read every 3 while one runs.
  const ended = { timeout: 15_000 };

  await page.getByRole("button", { name: "デモ銀行を今すぐ取得" }).click();
  await expect(
    page.getByRole("button", { name: "デモ銀行を取得中" }),
  ).toBeDisabled();
  if (isPc()) await expect(row(page, "デモ銀行")).toContainText("次回 —");
  await expect(
    page.getByRole("button", { name: "デモ銀行を今すぐ取得" }),
  ).toBeEnabled(ended);
  await expect(row(page, "デモ銀行")).toContainText("たった今");

  await page.getByRole("button", { name: "貯蓄用を再取得" }).click();
  await expect(
    page.getByRole("button", { name: "貯蓄用を取得中" }),
  ).toBeVisible();
  await expect(row(page, "貯蓄用")).toContainText("正常", ended);
  await expect(row(page, "貯蓄用")).toContainText("たった今");
  await expect(
    page.getByRole("button", { name: "貯蓄用を今すぐ取得" }),
  ).toBeEnabled();
  await expect(filter(page, "対応が必要")).toHaveText("対応が必要 3");
});

/** Starts a sync of the Connection named `name` as its schedule would, ending 4 seconds later. */
const syncOnSchedule = (page: Page, name: string) =>
  page.evaluate(
    ({ key, email, name }) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      for (const c of state.connections[email]) {
        if (c.name === name) {
          c.sync = {
            step: "succeed",
            at: new Date(Date.now() + 4_000).toISOString(),
          };
        }
      }
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    { key: MEMORY_KEY, email: demoUser.email, name },
  );

test("a sync its schedule starts shows as 取得中 on 接続 and the Connection's page, until it ends", async ({
  page,
}) => {
  await signIn(page);
  const ended = { timeout: 15_000 };
  const demo = row(page, "デモ銀行");
  await expect(demo).toContainText("正常");

  // Only the watch tells the page: nothing is read on a timer while it is live and no sync was asked for.
  await syncOnSchedule(page, "デモ銀行");
  await expect(demo).toContainText("取得中");
  await expect(demo).not.toContainText("正常");
  await expect(demo).toContainText("正常", ended);
  await expect(demo).toContainText("たった今");

  const name = demo.getByText("デモ銀行", { exact: true });
  await (isPc() ? name.click() : name.tap());
  await expect(page).toHaveURL(/\/connections\/[0-9A-Z]{26}\/$/);
  const main = page.getByRole("main");
  await expect(main.getByText("正常", { exact: true })).toBeVisible();
  await syncOnSchedule(page, "デモ銀行");
  await expect(main.getByText("取得中", { exact: true })).toBeVisible();
  await expect(main.getByText("正常", { exact: true })).toBeVisible(ended);
});

test("a sync that did not start says why, until that sync ends", async ({
  page,
}) => {
  await signIn(page);
  // A sync starts elsewhere, by its schedule or on another device, after the page has loaded.
  await page.evaluate(
    ({ key, email }) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      for (const c of state.connections[email]) {
        if (c.name === "旅行用") {
          c.sync = {
            step: "succeed",
            at: new Date(Date.now() + 4_000).toISOString(),
          };
        }
      }
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    { key: MEMORY_KEY, email: demoUser.email },
  );

  await page.getByRole("button", { name: "旅行用を今すぐ取得" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "旅行用" }),
  ).toHaveText("旅行用は取得中です。終わると一覧に反映します。");
  await expect(
    page.getByRole("button", { name: "旅行用を取得中" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("alert").filter({ hasText: "旅行用" }),
  ).toHaveCount(0, { timeout: 15_000 });
  await expect(row(page, "旅行用")).toContainText("たった今");
});

test("relative times keep up in a page left open", async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  // No sync runs, so the list is not read again: only the clock can redraw it.
  await page.evaluate(
    ({ key, email }) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      for (const c of state.connections[email]) {
        if (c.status.kind === "awaitingChallenge") {
          c.status = { kind: "healthy" };
          c.sync = null;
        }
      }
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    { key: MEMORY_KEY, email: demoUser.email },
  );
  await page.reload();
  await expect(row(page, "デモ銀行")).toContainText("1時間前");
  await page.clock.fastForward("01:00:00");
  await expect(row(page, "デモ銀行")).toContainText("2時間前");
  if (isPc()) {
    await expect(row(page, "デモ銀行")).toContainText("次回 22時間後");
  }
});
