import { expect, type Page, test } from "@playwright/test";
import { demoQrCodeUrl } from "../src/adapters/memory/challenges";
import { demoUser } from "../src/adapters/memory/seed";
import { MEMORY_KEY } from "../src/adapters/memory/state";

// The seed's 生活費用 waits on a one-time password; dev's demo accepts these.
const ONE_TIME_PASSWORD = "123456";
const CAPTCHA_TEXT = "Mk7pQ";
const QUESTION_ANSWER = "742";

const isPc = () => test.info().project.name === "pc";

async function signIn(page: Page) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(demoUser.email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
}

/** A Connection's row on 接続: in the table on a PC, the list on a phone. */
const row = (page: Page, name: string) =>
  (isPc()
    ? page.getByRole("table").locator("tbody tr")
    : page.getByRole("main").getByRole("listitem")
  ).filter({ hasText: new RegExp(`^${name}`) });

const banner = (page: Page, name: string) =>
  page.getByRole("region", { name: `${name}の追加認証` });

/** In-memory steps take a second or two, and the watch looks every half second. */
const soon = { timeout: 10_000 };

/** Changes the stored Connection named `name` as a sync elsewhere would. */
async function changeStored(
  page: Page,
  name: string,
  change: "raiseOtp" | "expire" | "breakImage" | "renewQrCode",
  renewed = demoQrCodeUrl(2),
) {
  await page.evaluate(
    ({ key, email, name, change, renewed }) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      for (const c of state.connections[email]) {
        if (c.name !== name) continue;
        if (change === "raiseOtp") {
          c.challenge = "oneTimePassword";
          c.sync = { step: "raise", at: new Date().toISOString() };
        } else if (change === "breakImage") {
          c.status.challenge.imageUrl = "/missing-captcha.svg";
        } else if (change === "renewQrCode") {
          c.status.challenge.imageUrl = renewed;
        } else {
          c.status.challenge.expiresAt = new Date(
            Date.now() - 1_000,
          ).toISOString();
        }
      }
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    {
      key: MEMORY_KEY,
      email: demoUser.email,
      name,
      change,
      renewed,
    },
  );
}

async function openChallenge(page: Page, name: string, action: string) {
  await banner(page, name).getByRole("link", { name: action }).click();
  await expect(page).toHaveURL(/\/connections\/[0-9A-Z]{26}\/challenge\/$/);
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("the banner and the row show a Challenge, and the right code lets the sync go on", async ({
  page,
}) => {
  await signIn(page);
  await expect(banner(page, "生活費用")).toContainText(
    isPc()
      ? "生活費用(デモ銀行)がワンタイムパスワードを待っています"
      : "生活費用がOTPを待っています",
  );
  await expect(banner(page, "生活費用")).toContainText(
    isPc() ? /あと[78]分で今回の取得を中止します。/ : /残り[78]分。/,
  );
  await expect(row(page, "生活費用")).toContainText("OTP待ち");
  if (isPc()) {
    await expect(row(page, "生活費用")).toContainText(/残り[78]分/);
    await expect(
      page.getByRole("link", { name: "生活費用のコードを入力" }),
    ).toBeVisible();
  }

  await openChallenge(page, "生活費用", "コードを入力");
  await expect(page.getByText("ワンタイムパスワード · デモ銀行")).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "入力期限" }),
  ).toBeVisible();
  const left = page.getByText(/^残り [78]:\d\d$/);
  // Read aloud only at its last minute, not each second.
  await expect(left).toHaveAttribute("aria-live", "off");
  const before = await left.textContent();
  await expect(left).not.toHaveText(before ?? "");
  await expect(
    page.getByText("末尾 •••• 21 の携帯電話番号に送信されています。"),
  ).toBeVisible();
  const field = page.getByLabel("SMSで届いた6桁のコード");
  await expect(field).toHaveAttribute("inputmode", "numeric");
  await expect(field).toHaveAttribute("autocomplete", "one-time-code");

  const send = page.getByRole("button", { name: "送信して取得を続ける" });
  await send.click();
  const missing = page.getByRole("alert").filter({
    hasText: "SMSで届いた6桁のコードを入力してください。",
  });
  await expect(missing).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute(
    "aria-describedby",
    new RegExp(`${await missing.getAttribute("id")}`),
  );

  await field.fill(ONE_TIME_PASSWORD);
  await send.click();
  // Back on 接続 once the sync took the answer: it goes on, then ends.
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(banner(page, "生活費用")).toHaveCount(0);
  await expect(row(page, "生活費用")).toContainText("正常");
  await expect(row(page, "生活費用")).toContainText("たった今", soon);

  expect(page.url()).not.toContain(ONE_TIME_PASSWORD);
  const kept = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  expect(kept).not.toContain(ONE_TIME_PASSWORD);
});

test("a Challenge a sync raises shows in real time, without a reload", async ({
  page,
}) => {
  await signIn(page);
  await page.evaluate(() => {
    (window as unknown as { stayed: boolean }).stayed = true;
  });
  // 旅行用 is healthy and no sync of it runs, so nothing but the watch reads the list again.
  await changeStored(page, "旅行用", "raiseOtp");

  await expect(banner(page, "旅行用")).toBeVisible(soon);
  await expect(row(page, "旅行用")).toContainText("OTP待ち");
  expect(
    await page.evaluate(
      () => (window as unknown as { stayed?: boolean }).stayed,
    ),
  ).toBe(true);
});

test("a CAPTCHA shows its image, and its text keeps its case", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "接続を追加" }).click();
  await page.getByLabel("接続の名前").fill("家族用");
  // The demo raises a CAPTCHA for a login ID that starts with "captcha".
  await page.getByLabel("ログインID").fill("captcha-family");
  await page.getByLabel("ログインパスワード").fill("family-password");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();

  await expect(banner(page, "家族用")).toContainText(
    isPc()
      ? "家族用(デモ銀行)が画像認証を待っています"
      : "家族用が画像認証を待っています",
    soon,
  );
  await expect(row(page, "家族用")).toContainText("画像認証待ち");

  await openChallenge(page, "家族用", "文字を入力");
  const image = page.getByRole("img", {
    name: "金融機関のサイトに表示された認証画像",
  });
  await expect(image).toBeVisible();
  expect(
    await image.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
  await expect(
    page.getByText(
      "大文字と小文字を区別します。読み取れない場合はスキップしてください。",
    ),
  ).toBeVisible();
  const field = page.getByLabel("画像に表示されている文字");
  await expect(field).toHaveAttribute("autocapitalize", "off");
  await field.fill(CAPTCHA_TEXT);
  await expect(field).toHaveValue(CAPTCHA_TEXT);
  await page.getByRole("button", { name: "送信して取得を続ける" }).click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(row(page, "家族用")).toContainText("正常");
  await expect(row(page, "家族用")).toContainText("たった今", soon);
});

test("a question shows the Institution's own words, answered in 回答", async ({
  page,
}) => {
  await signIn(page);
  // The demo asks for a card's security code for a login ID that starts with "question".
  await addRaising(page, "question-family");
  await expect(banner(page, "家族用")).toContainText(
    isPc()
      ? "家族用(デモ銀行)が質問への回答を待っています"
      : "家族用が回答を待っています",
  );
  await expect(row(page, "家族用")).toContainText("回答待ち");

  await openChallenge(page, "家族用", "回答する");
  const field = page.getByRole("textbox", { name: "回答" });
  // The question is the field's description, so a screen reader reads it with the field.
  await expect(field).toHaveAccessibleDescription(
    "カード裏面に印字されているセキュリティコード（3桁）を入力してください。",
  );
  await expect(
    page.getByText(
      "カード裏面に印字されているセキュリティコード（3桁）を入力してください。",
    ),
  ).toBeVisible();
  await field.fill(QUESTION_ANSWER);
  await page.getByRole("button", { name: "送信して取得を続ける" }).click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(row(page, "家族用")).toContainText("正常");
});

/** Adds 家族用 with a login ID that makes the demo raise a Challenge, and waits for its banner. */
async function addRaising(page: Page, loginId: string) {
  await page.getByRole("link", { name: "接続を追加" }).click();
  await page.getByLabel("接続の名前").fill("家族用");
  await page.getByLabel("ログインID").fill(loginId);
  await page.getByLabel("ログインパスワード").fill("family-password");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();
  await expect(banner(page, "家族用")).toBeVisible(soon);
}

test("an approval shows its QR code, renewed in place, until the User says they approved", async ({
  page,
}) => {
  await signIn(page);
  // The demo asks for an approval by QR code for a login ID that starts with "approval".
  await addRaising(page, "approval-family");
  await expect(banner(page, "家族用")).toContainText(
    isPc()
      ? "家族用(デモ銀行)がログイン承認を待っています"
      : "家族用が承認を待っています",
  );
  await expect(row(page, "家族用")).toContainText("承認待ち");

  await openChallenge(page, "家族用", "承認する");
  await expect(page.getByText("ログイン承認 · デモ銀行")).toBeVisible();
  const code = page.getByRole("img", {
    name: "金融機関のサイトに表示されたQRコード",
  });
  await expect(code).toBeVisible();
  expect(
    await code.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
  await expect(
    page.getByText("デモ銀行アプリの「QRコード読み取り」で読み取り", {
      exact: false,
    }),
  ).toBeVisible();
  // A phone cannot scan its own screen.
  await expect(
    page.getByText("このスマートフォンで見ている場合は", { exact: false }),
  ).toBeVisible({ visible: !isPc() });
  await expect(page.getByRole("textbox")).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as { stayed: boolean }).stayed = true;
  });
  // The sync renews the expired code; the screen shows the new one without a reload.
  await changeStored(page, "家族用", "renewQrCode");
  await expect(code).toHaveAttribute("src", demoQrCodeUrl(2), soon);
  expect(
    await page.evaluate(
      () => (window as unknown as { stayed?: boolean }).stayed,
    ),
  ).toBe(true);

  await page.getByRole("button", { name: "承認しました" }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(row(page, "家族用")).toContainText("正常");
  await expect(row(page, "家族用")).toContainText("たった今", soon);
});

test("a renewed QR code gets its own try at loading after the last one would not load", async ({
  page,
}) => {
  await signIn(page);
  await addRaising(page, "approval-family");
  await changeStored(page, "家族用", "breakImage");
  await openChallenge(page, "家族用", "承認する");
  const broken = page.getByText(
    "画像を読み込めませんでした。今回はスキップしてください。",
  );
  await expect(broken).toBeVisible();

  // The renewed code's first URL fails, as an expired signature would; the list read again then
  // signs it anew, and that one loads.
  const svg = decodeURIComponent(demoQrCodeUrl(2).split(",")[1] ?? "");
  await page.route("**/renewed-qr.svg?*", async (route) => {
    if (route.request().url().endsWith("sig=1")) {
      await changeStored(
        page,
        "家族用",
        "renewQrCode",
        "/renewed-qr.svg?sig=2",
      );
      await route.fulfill({ status: 403 });
    } else {
      await route.fulfill({ contentType: "image/svg+xml", body: svg });
    }
  });
  await changeStored(page, "家族用", "renewQrCode", "/renewed-qr.svg?sig=1");
  const code = page.getByRole("img", {
    name: "金融機関のサイトに表示されたQRコード",
  });
  await expect(code).toHaveAttribute("src", "/renewed-qr.svg?sig=2", soon);
  await expect(broken).toHaveCount(0);
  await page.waitForFunction(
    (img) => (img as HTMLImageElement | null)?.complete,
    await code.elementHandle(),
  );
  expect(
    await code.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
});

test("an approval by notification shows the Institution's word alone, and may be skipped", async ({
  page,
}) => {
  await signIn(page);
  await addRaising(page, "push-family");
  await openChallenge(page, "家族用", "承認する");
  await expect(
    page.getByText(
      "デモ銀行アプリに届いた通知を開き、ログインを承認してください。",
    ),
  ).toBeVisible();
  await expect(page.getByRole("img", { name: /QRコード/ })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "承認しました" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "今回はスキップ" }).click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(row(page, "家族用")).toContainText("取得失敗");
});

test("今回はスキップ ends the sync, and the next scheduled one asks again", async ({
  page,
}) => {
  await signIn(page);
  await openChallenge(page, "生活費用", "コードを入力");
  await page.getByRole("button", { name: "今回はスキップ" }).click();

  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(banner(page, "生活費用")).toHaveCount(0);
  await expect(row(page, "生活費用")).toContainText("取得失敗");
  await expect(row(page, "生活費用")).toContainText("追加認証が未完了");
});

test("an answer after the Answer Window ended is refused", async ({ page }) => {
  await signIn(page);
  await openChallenge(page, "生活費用", "コードを入力");
  // It ends while the page still counts down: this device's clock runs behind the server's.
  await changeStored(page, "生活費用", "expire");

  const field = page.getByLabel("SMSで届いた6桁のコード");
  await field.fill(ONE_TIME_PASSWORD);
  await page.getByRole("button", { name: "送信して取得を続ける" }).click();

  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "入力期限を過ぎたため、今回の取得を中止しました。次回の定期取得で再挑戦します。",
  );
  await expect(page.getByText("残り 0:00")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "送信して取得を続ける" }),
  ).toBeDisabled();
  await expect(field).toHaveValue("");
});

test("a Connection's own page links to the Challenge it waits on", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "生活費用の設定" }).click();
  await expect(page).toHaveURL(/\/connections\/[0-9A-Z]{26}\/$/);
  await openChallenge(page, "生活費用", "コードを入力");
});

test("a CAPTCHA image that will not load is fetched again once, then the User may skip", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("link", { name: "接続を追加" }).click();
  await page.getByLabel("接続の名前").fill("家族用");
  await page.getByLabel("ログインID").fill("captcha-family");
  await page.getByLabel("ログインパスワード").fill("family-password");
  await page
    .getByRole("button", { name: "保存して最初の取得を始める" })
    .click();
  await expect(banner(page, "家族用")).toBeVisible(soon);
  // Every read of the list gives this URL, as an expired one would keep failing.
  await changeStored(page, "家族用", "breakImage");
  let loads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/missing-captcha.svg")) loads++;
  });

  await openChallenge(page, "家族用", "文字を入力");
  await expect(
    page.getByText("画像を読み込めませんでした。今回はスキップしてください。"),
  ).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(loads).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "今回はスキップ" }).click();
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible(soon);
  await expect(row(page, "家族用")).toContainText("取得失敗");
});
