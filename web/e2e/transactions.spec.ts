import { expect, type Page, test } from "@playwright/test";
import { demoUser } from "../src/adapters/memory/seed";
import { MEMORY_KEY } from "../src/adapters/memory/state";
import { CONNECTIONS, transactionHref, transactionsHref } from "../src/routes";

// The seed's dates count back from the page's first load; this pins them, and the clock they are
// shown on, so 今月 is 2026年12月.
test.use({ timezoneId: "Asia/Tokyo" });
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-10T06:30:00+09:00"));
});

const isPc = () => test.info().project.name === "pc";

/** The first Account of the seed's `index`th Connection. */
function seededAccount(index: number) {
  const connection = demoUser.connections?.[index];
  const account = connection?.accounts?.[0];
  if (!connection || !account) throw new Error(`No Account at ${index}`);
  return { ...account, connectionId: connection.id };
}

const bank = seededAccount(0);
const card = seededAccount(1);
const amazonId = bank.transactions?.find(
  (t) => t.revisions[0].description === "AMAZON.CO.JP",
)?.id;
if (!amazonId) throw new Error("The seed has no AMAZON.CO.JP");
const amazon = { id: amazonId };

/** The address, as the page shows it: in full, query included. */
const at = (path: string) => new RegExp(`${path.replace(/[?]/g, "\\$&")}$`);

async function signIn(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
}

/** 明細 opens on the first Account. */
async function openTransactions(page: Page) {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "明細" })
    .click();
  await expect(page.getByRole("heading", { name: "明細" })).toBeVisible();
  await expect(page).toHaveURL(at(transactionsHref(bank)));
}

/** Each Transaction: a row of the table on a PC, an item of the list on a phone. */
const rows = (page: Page) =>
  isPc()
    ? page.getByRole("table").locator("tbody tr")
    : page.getByRole("main").getByRole("listitem");

/** The Account picker; it shows the Account chosen. */
const picker = (page: Page) => page.getByRole("combobox", { name: "口座" });

const row = (page: Page, text: string) => rows(page).filter({ hasText: text });

test("lists an Account's Transactions, the latest first, and opens one with its history", async ({
  page,
}) => {
  await openTransactions(page);

  await expect(picker(page)).toContainText(/デモ銀行.*普通預金/);
  // A PC puts it beside the picker, a phone inside it.
  await expect(
    page.getByText("最終取得 12/10 05:30").filter({ visible: true }),
  ).toBeVisible();
  await expect(rows(page)).toContainText([
    "セブン-イレブン 渋谷宇田川町店",
    "スターバックス コーヒー",
    "生活費用 11月請求分",
    "AMAZON.CO.JP",
    "ユニクロ 渋谷店",
    "ENEOS 渋谷SS",
    "給与 デモ商事",
  ]);
  await expect(rows(page)).toHaveCount(7);
  await expect(row(page, "セブン-イレブン")).toContainText("12/09");
  await expect(row(page, "セブン-イレブン")).toContainText("−648");
  await expect(row(page, "セブン-イレブン")).toContainText("速報");
  await expect(row(page, "ENEOS")).toContainText("確定");
  await expect(row(page, "ユニクロ")).toContainText("取消");
  await expect(row(page, "給与")).toContainText("285,000");
  // Only a revised one shows its version.
  await expect(row(page, "AMAZON.CO.JP")).toContainText("版2");
  await expect(row(page, "ENEOS")).not.toContainText("版");

  await page.getByRole("link", { name: "AMAZON.CO.JP" }).click();
  await expect(page).toHaveURL(at(transactionHref(bank, amazon.id, "2026-12")));
  const detail = page.getByRole("complementary", { name: "AMAZON.CO.JP" });
  await expect(detail).toContainText("−3,480 JPY");
  await expect(detail.getByRole("definition")).toContainText([
    "確定",
    "2026-12-06",
    "2026-12-10",
    "AMAZON.CO.JP",
  ]);
  const revisions = detail
    .getByRole("region", { name: "変更履歴" })
    .getByRole("listitem");
  await expect(revisions).toHaveText([
    "版2 · 加盟店名を更新「ｱﾏｿﾞﾝ」→「AMAZON.CO.JP」12/10 06:05",
    "版1 · 最初の取得12/07 06:04",
  ]);

  if (isPc()) {
    // Beside the table, with its row marked.
    await expect(rows(page)).toHaveCount(7);
    await expect(
      page.getByRole("link", { name: "AMAZON.CO.JP" }),
    ).toHaveAttribute("aria-current", "true");
  } else {
    await expect(
      page.getByRole("heading", { name: "取引の詳細" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "明細に戻る" }).click();
    await expect(rows(page)).toHaveCount(7);
    await expect(page).toHaveURL(at(transactionsHref(bank, "2026-12")));
  }
});

test("shows a bank debit that pays a card as カード引き落とし, not as spending", async ({
  page,
}) => {
  await openTransactions(page);
  const debit = row(page, "生活費用 11月請求分");
  await expect(debit).toContainText("相殺済み");
  await expect(debit).toContainText("−1,590");
  await expect(debit).not.toContainText("確定");
  if (isPc()) {
    await expect(
      page.getByRole("link", { name: "生活費用 11月請求分の引き落とし" }),
    ).toBeVisible();
    await expect(debit).toContainText("ﾃﾞﾓｶｰﾄﾞ · カードの利用と相殺");
    await expect(debit).toContainText("支出に数えない");
    await expect(
      page.getByText(
        "カード引き落としは、カードの請求額・支払日と一致したものを自動で相殺します。相殺した引き落としは、連携アプリに支出として渡しません。",
      ),
    ).toBeVisible();
  } else {
    await expect(debit).toContainText("カード利用と相殺");
    await expect(
      page.getByText(
        "相殺済みの引き落としは、連携アプリに支出として渡しません。",
      ),
    ).toBeVisible();
  }
  // Every other row is an ordinary one.
  await expect(rows(page).filter({ hasText: "相殺済み" })).toHaveCount(1);

  // A card's own uses are its spending: nothing there is offset.
  await page.goto(transactionsHref(card, "2026-11"));
  await expect(rows(page)).toContainText(["NETFLIX.COM"]);
  await expect(page.getByText(/相殺/)).toHaveCount(0);
});

test("picks another Account, and steps back to a month with Transactions", async ({
  page,
}) => {
  await openTransactions(page);

  await picker(page).click();
  await page.getByRole("option", { name: "生活費用 · デモカード" }).click();
  await expect(page).toHaveURL(at(transactionsHref(card, "2026-12")));
  await expect(page.getByText("2026年12月の明細はありません。")).toBeVisible();
  // Nothing after this month.
  await expect(page.getByRole("link", { name: "次の月" })).toHaveCount(0);

  await page.getByRole("link", { name: "前の月" }).click();
  await expect(page).toHaveURL(at(transactionsHref(card, "2026-11")));
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, "NETFLIX.COM")).toContainText("11/20");
  await expect(picker(page)).toContainText(/生活費用.*デモカード/);

  await page.getByRole("link", { name: "次の月" }).click();
  await expect(page.getByText("2026年12月の明細はありません。")).toBeVisible();
});

test("a User with no Accounts yet is told where they come from", async ({
  page,
}) => {
  await openTransactions(page);
  await page.evaluate((key) => {
    const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    state.accounts = {};
    sessionStorage.setItem(key, JSON.stringify(state));
  }, MEMORY_KEY);
  await page.reload();

  await expect(page.getByText("まだ口座がありません")).toBeVisible();
  await expect(picker(page)).toHaveCount(0);

  // 明細 goes to 接続, where Accounts come from.
  const menu = page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "明細" });
  await expect(menu).toHaveAttribute("href", CONNECTIONS);
  await menu.click();
  await expect(page).toHaveURL(at(CONNECTIONS));
});

test("an Account a later sync finds shows up at the next navigation, without a reload", async ({
  page,
}) => {
  await openTransactions(page);
  await page.evaluate(
    ({ key, connectionId }) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      state.accounts[state.session].push({
        id: "01M70C1R00J5ZK6Y8X2W4V3T9S",
        connectionId,
        kind: "bank",
        name: "後から見つかった口座",
      });
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    { key: MEMORY_KEY, connectionId: card.connectionId },
  );

  const menu = page.getByRole("navigation", { name: "メインメニュー" });
  await menu.getByRole("link", { name: "接続" }).click();
  await menu.getByRole("link", { name: "明細" }).click();
  await expect(page).toHaveURL(at(transactionsHref(bank)));
  await picker(page).click();
  await expect(
    page.getByRole("option", { name: /後から見つかった口座/ }),
  ).toBeVisible();
});

test("opens a Transaction straight from its address, and again on a reload", async ({
  page,
}) => {
  await signIn(page);
  const address = transactionHref(bank, amazon.id, "2026-12");
  await page.goto(address);

  const detail = page.getByRole("complementary", { name: "AMAZON.CO.JP" });
  await expect(detail).toContainText("−3,480 JPY");
  await page.reload();
  await expect(detail).toContainText("−3,480 JPY");
  await expect(page).toHaveURL(at(address));
});

test("says so when the address names an Account or Transaction the User does not hold", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(
    transactionsHref({ ...bank, id: "01M70C1R00AAAAAAAAAAAAAAAA" }),
  );
  await expect(
    page.getByText("この口座は見つかりませんでした。"),
  ).toBeVisible();

  // A Connection's Account under another Connection is not there either.
  await page.goto(
    transactionsHref({ ...card, connectionId: bank.connectionId }),
  );
  await expect(
    page.getByText("この口座は見つかりませんでした。"),
  ).toBeVisible();

  await page.goto(transactionHref(bank, "01M8QEDC00W2KS0VGJ3SB66W3Z"));
  await expect(
    page.getByText("この明細は見つかりませんでした。"),
  ).toBeVisible();

  // An ID that is not percent-encoded right names nothing; a phone still has a way back.
  await page.goto("/connections/%E0/accounts/x/transactions/x/");
  await expect(
    page.getByText("この口座は見つかりませんでした。"),
  ).toBeVisible();
  if (!isPc()) {
    await page.getByRole("link", { name: "接続に戻る" }).click();
    await expect(page).toHaveURL(at(CONNECTIONS));
  }
});
