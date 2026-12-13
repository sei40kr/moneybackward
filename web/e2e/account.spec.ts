import { expect, type Page, test } from "@playwright/test";
import { demoUser } from "../src/adapters/memory/seed";
import { emailedCode } from "./mail";
import { signOut } from "./session";

const NEW_EMAIL = "new-address@example.com";

const isPc = () => test.info().project.name === "pc";

async function signIn(page: Page, email = demoUser.email) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(demoUser.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

async function openSettings(page: Page) {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "設定" })
    .click();
}

test("アカウント shows the address and when the password last changed", async ({
  page,
}) => {
  await openSettings(page);
  // A PC's card and a phone's rows are both on the page; one of them shows.
  const shown = (text: string | RegExp) =>
    page.getByText(text).filter({ visible: true });
  // The address also names where 通知 emails go.
  await expect(shown(demoUser.email).first()).toBeVisible();
  await expect(shown(/^最終変更 \d{4}\/\d{2}\/\d{2}$/)).toBeVisible();
});

test("changes the address once the code sent to it is typed", async ({
  page,
}) => {
  await openSettings(page);
  await page
    .getByRole("link", {
      name: isPc() ? "メールアドレスを変更" : "メールアドレス",
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "メールアドレスを変更" }),
  ).toBeVisible();

  const send = page.getByRole("button", { name: "確認コードを送る" });
  await page.getByLabel("新しいメールアドレス").fill(demoUser.email);
  await expect(send).toBeDisabled();
  await page.getByLabel("新しいメールアドレス").fill(NEW_EMAIL);
  await send.click();
  await expect(
    page.getByText(`${NEW_EMAIL} に確認コードを送りました。`),
  ).toBeVisible();

  await page.getByLabel("確認コード").fill("000000x");
  await page.getByRole("button", { name: "メールアドレスを変更" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "確認コードが正しくない" }),
  ).toBeVisible();

  const code = await emailedCode(page, NEW_EMAIL);
  expect(code).toBeTruthy();
  await page.getByLabel("確認コード").fill(code as string);
  await page.getByRole("button", { name: "メールアドレスを変更" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: NEW_EMAIL }),
  ).toBeVisible();

  // The new address signs in, and the old one no longer does.
  await signOut(page);
  await signIn(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "正しくありません" }),
  ).toBeVisible();
  await signIn(page, NEW_EMAIL);
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

test("until the code is typed, the current address still signs in", async ({
  page,
}) => {
  await openSettings(page);
  await page.goto("/settings/email/");
  await page.getByLabel("新しいメールアドレス").fill(NEW_EMAIL);
  await page.getByRole("button", { name: "確認コードを送る" }).click();
  await expect(page.getByLabel("確認コード")).toBeVisible();

  await signOut(page);
  await signIn(page, NEW_EMAIL);
  await expect(
    page.getByRole("alert").filter({ hasText: "正しくありません" }),
  ).toBeVisible();
  await signIn(page);
  await expect(page.getByRole("heading", { name: "接続" })).toBeVisible();
});

test("lists the devices signed in, and logs out one or every other", async ({
  page,
}) => {
  await openSettings(page);
  if (!isPc()) {
    await expect(
      page.getByRole("link", { name: /ログイン中の端末/ }),
    ).toContainText("3台");
    await page.getByRole("link", { name: /ログイン中の端末/ }).click();
    await expect(page).toHaveURL(/\/sessions\/$/);
  }
  const devices = isPc()
    ? page.getByRole("table").getByRole("row")
    : page
        .getByRole("list", { name: "ログイン中の端末" })
        .getByRole("listitem");
  // This device first, then the one used last.
  await expect(devices.filter({ hasText: "この端末" })).toHaveCount(1);
  await expect(devices.filter({ hasText: "Safari · iPhone(PWA)" })).toHaveCount(
    1,
  );
  await expect(devices.filter({ hasText: "Firefox · Windows" })).toHaveCount(1);
  // 場所: the country of the last use, an ISO code put in Japanese.
  await expect(
    devices.filter({ hasText: "Safari · iPhone(PWA)" }),
  ).toContainText("日本");

  await page
    .getByRole("button", { name: "Safari · iPhone(PWA)をログアウト" })
    .click();
  await expect(devices.filter({ hasText: "Safari · iPhone(PWA)" })).toHaveCount(
    0,
  );
  await expect(devices.filter({ hasText: "Firefox · Windows" })).toHaveCount(1);

  await page
    .getByRole("button", { name: "ほかの端末をすべてログアウト" })
    .click();
  await expect(devices.filter({ hasText: "Firefox · Windows" })).toHaveCount(0);
  await expect(devices.filter({ hasText: "この端末" })).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "ほかの端末をすべてログアウト" }),
  ).toBeDisabled();
});

// fec4446 lifted the design's 880px cap at a User's request: the pages fill the window.
test("アカウント fills the main area's width on a wide screen", async ({
  page,
}) => {
  test.skip(!isPc(), "a phone's pages are full width anyway");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openSettings(page);
  const card = page.getByRole("region", { name: "アカウント" });
  await expect(card).toBeVisible();

  const main = await page.getByRole("main").evaluate((el) => {
    const style = getComputedStyle(el);
    const { left, width } = el.getBoundingClientRect();
    const start = left + Number.parseFloat(style.paddingLeft);
    return {
      start,
      end: left + width - Number.parseFloat(style.paddingRight),
    };
  });
  const box = await card.boundingBox();
  expect(box?.x).toBeCloseTo(main.start, 0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(main.end, 0);
});
