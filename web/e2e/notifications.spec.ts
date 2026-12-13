import { expect, type Page, test } from "@playwright/test";
import { demoUser, invitedUser } from "../src/adapters/memory/seed";
import { type FakePush, MEMORY_KEY } from "../src/adapters/memory/state";
import { signOut } from "./session";

async function signIn(page: Page, user = demoUser) {
  await page.goto("/login/");
  await page.getByLabel("メールアドレス").fill(user.email);
  await page.getByLabel("パスワード", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

async function openSettings(page: Page) {
  await signIn(page);
  await gotoSettings(page);
}

async function gotoSettings(page: Page) {
  await page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "設定" })
    .click();
  await expect(page.getByRole("heading", { name: "設定" })).toBeVisible();
}

// A PC's card and a phone's group are both on the page; one of them shows. Its input is visually
// hidden under the drawn switch, so clicks are forced.
const toggle = (page: Page, name: string) =>
  page.getByRole("switch", { name, exact: true }).filter({ visible: true });

/** What the in-memory browser says of this device's Web Push. */
const push = (page: Page) =>
  page.evaluate(
    (key) =>
      (JSON.parse(sessionStorage.getItem(key) ?? "{}") as { push: FakePush })
        .push,
    MEMORY_KEY,
  );

/** Stands for a browser whose permission is `permission`, from the next load on. */
async function setPermission(page: Page, permission: FakePush["permission"]) {
  await page.evaluate(
    ([key, permission]) => {
      const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      state.push.permission = permission;
      sessionStorage.setItem(key, JSON.stringify(state));
    },
    [MEMORY_KEY, permission] as const,
  );
  await page.reload();
}

test("通知 shows this device and the address, with email on", async ({
  page,
}) => {
  await openSettings(page);
  await expect(toggle(page, "メール")).toBeChecked();
  await expect(toggle(page, "Web Push(この端末)")).not.toBeChecked();
  await expect(
    page.getByText(demoUser.email).filter({ visible: true }).nth(1),
  ).toBeVisible();
});

test("turning email off and on again stays across a reload", async ({
  page,
}) => {
  await openSettings(page);
  await toggle(page, "メール").click({ force: true });
  await expect(toggle(page, "メール")).not.toBeChecked();
  await page.reload();
  await expect(toggle(page, "メール")).not.toBeChecked();
  await toggle(page, "メール").click({ force: true });
  await page.reload();
  await expect(toggle(page, "メール")).toBeChecked();
});

test("asks nothing on load, and turns Web Push on with a click", async ({
  page,
}) => {
  await openSettings(page);
  const web = toggle(page, "Web Push(この端末)");
  await expect(web).toBeEnabled();
  expect((await push(page)).asked).toBe(0);
  await web.click({ force: true });
  await expect(web).toBeChecked();
  expect((await push(page)).asked).toBe(1);
  await page.reload();
  await expect(web).toBeChecked();
  await web.click({ force: true });
  await expect(web).not.toBeChecked();
});

/** Signs in as another User, who sets their own password on first sign-in, and opens 設定. */
async function switchToInvitedUser(page: Page) {
  await signIn(page, invitedUser);
  const password = "a-new-password-1";
  await page.getByLabel("新しいパスワード", { exact: true }).fill(password);
  await page.getByLabel("新しいパスワード(確認)").fill(password);
  await page.getByRole("button", { name: "設定してログイン" }).click();
  await gotoSettings(page);
}

test("signing out turns this device's Web Push off, so the next User does not get it", async ({
  page,
}) => {
  await openSettings(page);
  await toggle(page, "Web Push(この端末)").click({ force: true });
  await expect(toggle(page, "Web Push(この端末)")).toBeChecked();
  await signOut(page);
  expect((await push(page)).subscribed).toBe(false);

  await switchToInvitedUser(page);
  await expect(toggle(page, "Web Push(この端末)")).not.toBeChecked();
});

test("signing in drops Web Push another User left on without signing out", async ({
  page,
}) => {
  await openSettings(page);
  await toggle(page, "Web Push(この端末)").click({ force: true });
  await expect(toggle(page, "Web Push(この端末)")).toBeChecked();
  // Their session ends here without ログアウト, as when its tokens expire.
  await page.evaluate((key) => {
    const state = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    state.session = null;
    sessionStorage.setItem(key, JSON.stringify(state));
  }, MEMORY_KEY);

  await switchToInvitedUser(page);
  await expect(toggle(page, "Web Push(この端末)")).not.toBeChecked();
});

test("a browser that blocked notifications shows Web Push off and why", async ({
  page,
}) => {
  await openSettings(page);
  await setPermission(page, "denied");
  const web = toggle(page, "Web Push(この端末)");
  await expect(web).toBeDisabled();
  await expect(web).not.toBeChecked();
  await expect(
    page
      .getByText("ブラウザの設定で通知が許可されていません")
      .filter({ visible: true }),
  ).toBeVisible();
});

test("a browser without Web Push says how to get it", async ({ page }) => {
  await openSettings(page);
  await setPermission(page, "unsupported");
  await expect(toggle(page, "Web Push(この端末)")).toBeDisabled();
  await expect(
    page.getByText(/ホーム画面に追加/).filter({ visible: true }),
  ).toBeVisible();
});
