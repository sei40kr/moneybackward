import {
  type CalendarDate,
  calendarDate,
  err,
  ok,
  type RememberedDevice,
  type Result,
  type SyncFailure,
  type Yen,
  yen,
} from "@moneybackward/domain";
import type {
  Answer,
  ChallengeImage,
  DeviceMemory,
  Scraper,
} from "@moneybackward/usecase";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  errors,
  type Frame,
  type Locator,
  type Page,
} from "playwright-core";

/**
 * Opens the page one scrape signs in on, in a browser of its own, from the state a Remembered
 * Device kept; the scrape closes the browser. Tests pass their own.
 */
export type OpenBrowser = (
  remembered: RememberedDevice | undefined,
) => Promise<Page>;

/**
 * A context with the cookies and storage `remembered` kept, or a fresh one when it cannot be read:
 * the bank then asks for the approval a new device needs. Neither failure's message is kept, since
 * both quote the state, cookie values and all.
 */
export async function contextFrom(
  browser: Browser,
  options: BrowserContextOptions,
  remembered: RememberedDevice | undefined,
): Promise<BrowserContext> {
  let storageState: BrowserContextOptions["storageState"];
  try {
    storageState =
      remembered === undefined ? undefined : JSON.parse(remembered);
  } catch {
    // Not JSON: a fresh context.
  }
  if (storageState !== undefined) {
    try {
      return await browser.newContext({ ...options, storageState });
    } catch {
      // Playwright refused the state's shape.
    }
  }
  return browser.newContext(options);
}

/** Keeps the browser's state as the Connection's Remembered Device, for the next sync. */
export async function rememberDevice(page: Page, device: DeviceMemory) {
  await device.remember(
    JSON.stringify(await page.context().storageState()) as RememberedDevice,
  );
}

/**
 * A headless Chromium that presents as the desktop Chrome it is, set up as a person in Japan would
 * have it (docs/adr/0004). Nothing hides it beyond that.
 */
export const openBrowser: OpenBrowser = async (remembered) => {
  // Before the first navigation no bank page or Credential is in play, and the remembered state is
  // never quoted (contextFrom): a failure here is logged whole, with what the browser printed.
  const printed: string[] = [];
  let opening = true;
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      // The full browser in its new headless mode. The headless shell names itself HeadlessChrome in
      // Sec-CH-UA and navigator.userAgentData, whatever the user agent says.
      channel: "chromium",
      args: [
        // Leaves navigator.webdriver unset, as in a browser a person opened.
        "--disable-blink-features=AutomationControlled",
        // Lambda's /dev/shm is too small for Chromium's shared memory.
        "--disable-dev-shm-usage",
        // Lambda refuses the new namespaces the zygote makes for each child it forks, even unsandboxed:
        // every renderer died with "credentials.cc: Check failed: Operation not permitted".
        "--no-zygote",
      ],
      logger: {
        isEnabled: (name) => name === "browser",
        log: (_, __, message) => {
          if (opening) printed.push(String(message));
        },
      },
    });
    const major = browser.version().split(".")[0];
    const context = await contextFrom(
      browser,
      {
        // Headless, the user agent still says HeadlessChrome; Chrome on the same OS does not.
        userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
        locale: "ja-JP",
        timezoneId: "Asia/Tokyo",
        viewport: { width: 1280, height: 800 },
      },
      remembered,
    );
    const page = await context.newPage();
    opening = false;
    return page;
  } catch (error) {
    opening = false;
    console.error(
      "The browser did not open:",
      error instanceof Error ? error.message : error,
      `\nWhat it printed:\n${printed.join("\n")}`,
    );
    await browser?.close().catch(() => {});
    throw error;
  }
};

/** Opens the browser and a blank page, and closes it: whether the browser starts at all. */
export async function probeBrowser(open: OpenBrowser = openBrowser) {
  const page = await open(undefined);
  try {
    await page.goto("about:blank");
    return { opened: page.url() === "about:blank" };
  } finally {
    await page.context().browser()?.close();
  }
}

/** How far a scrape got, for the one line logged when it ends in a failure. */
export type Trace = {
  /** A fixed name for the step, such as "mufg:submitCredentials". */
  stage: string;
  /** Whether the Credentials reached the bank, so that the attempt may count toward a lockout. */
  submitted: boolean;
  /** For siteChanged: the expectation that failed, as a fixed label, never the page's text. */
  expected?: string;
  /** Signed in: the scrape logs out once it ends. */
  signedIn: boolean;
};

/** siteChanged, recording which expectation of the page failed. */
export function siteChanged(trace: Trace, expected: string) {
  trace.expected = expected;
  return err("siteChanged" as const);
}

/** Runs `act`, which fails only if `expected` does not hold, recording it for the trace. */
export async function expecting<T>(
  trace: Trace,
  expected: string,
  act: () => Promise<T>,
): Promise<T> {
  trace.expected = expected;
  const result = await act();
  trace.expected = undefined;
  return result;
}

/**
 * Logs where a failed scrape stopped. The paths and titles of these banks' pages are fixed screen
 * names, such as /APL/LGP_P_01/RC/LG_0001/LG_0001_PC10 or MUFGあんしんパスログイン, with no personal data;
 * the query and hash are left out, since SMBC puts tokens there.
 */
async function logFailure(
  page: Page | undefined,
  trace: Trace,
  failure: string,
  error?: string,
) {
  let where: string | undefined;
  let title: string | undefined;
  let labels: string[] | undefined;
  if (page) {
    const url = new URL(page.url());
    where = url.origin + url.pathname;
    title = await Promise.race([
      page.title(),
      new Promise<undefined>((done) => setTimeout(done, 2_000)),
    ]).catch(() => undefined);
    // On a page the scraper does not know, its headings and buttons say what it asks for.
    if (failure === "siteChanged") {
      labels = await Promise.race([
        page.evaluate(labelsShown),
        new Promise<undefined>((done) => setTimeout(done, 2_000)),
      ]).catch(() => undefined);
    }
  }
  console.error(
    "The scrape failed:",
    JSON.stringify({
      stage: trace.stage,
      failure,
      error,
      submitted: trace.submitted,
      where,
      title,
      expected: trace.expected,
      labels,
    }),
  );
}

/**
 * The visible headings and button labels of the page, as fixed screen text: digits are masked, and
 * a label that may hold a name (one addressed with 様) or runs long is dropped. Then the fields the
 * page asks for, by type and name, never by value.
 */
function labelsShown(): string[] {
  const shown = [
    ...document.querySelectorAll<HTMLElement>(
      "h1, h2, h3, button, input[type=submit], input[type=button], a[role=button], a[class*=btn]",
    ),
  ].filter((element) => element.offsetParent !== null);
  const labels = shown.map((element) =>
    (element instanceof HTMLInputElement
      ? element.value
      : (element.textContent ?? "")
    )
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\d/g, "9"),
  );
  const fields = [
    ...document.querySelectorAll<HTMLInputElement>(
      "input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea",
    ),
  ]
    .filter((field) => field.offsetParent !== null)
    .map(
      (field) =>
        `field ${field.type}${field.id ? `#${field.id}` : ""}${field.name ? `[${field.name}]` : ""}`,
    );
  return [
    ...[
      ...new Set(
        labels.filter(
          (label) => label && label.length <= 30 && !label.includes("様"),
        ),
      ),
    ].slice(0, 20),
    ...fields.slice(0, 10),
  ];
}

/**
 * Runs a scrape in a browser of its own, logs where it stopped if it fails, logs out if it signed
 * in, and closes the browser. Playwright's errors are told apart by kind alone, since their
 * messages may quote the page.
 */
export async function inBrowser(
  open: OpenBrowser,
  device: DeviceMemory,
  bank: string,
  scrape: (page: Page, trace: Trace) => ReturnType<Scraper["scrape"]>,
  logOut: (page: Page) => Promise<unknown>,
): ReturnType<Scraper["scrape"]> {
  const trace: Trace = {
    stage: `${bank}:openBrowser`,
    submitted: false,
    signedIn: false,
  };
  let page: Page | undefined;
  try {
    page = await open(device.remembered);
    const result = await scrape(page, trace);
    if (!result.ok) await logFailure(page, trace, result.error);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Only the Playwright call it stopped in, such as "locator.click".
    const call = message.split(":")[0];
    const failure =
      error instanceof errors.TimeoutError
        ? ("siteChanged" as const)
        : /net::ERR_/.test(message)
          ? ("institutionUnavailable" as const)
          : undefined;
    await logFailure(
      page,
      trace,
      failure ?? "thrown",
      error instanceof errors.TimeoutError ? `TimeoutError in ${call}` : call,
    ).catch(() => {});
    if (failure) return err(failure);
    throw new Error(`The scrape stopped in ${call}`);
  } finally {
    if (page && trace.signedIn) await logOut(page).catch(() => {});
    await page?.context().browser()?.close();
  }
}

/** Text a bank shows when it turns a sign-in or a request away, and the failure it means. */
const REFUSALS: readonly [RegExp, SyncFailure][] = [
  // A locked login is the User's to clear with the bank, as a wrong password is.
  [/ロック|利用を停止|ご利用を制限/, "credentialsRejected"],
  [
    // Seen: エポスNet 「IDまたはパスワードが一致しません。」, Vpass 「入力されたVpassID又はパスワードが
    // 正しくない」, 福岡銀行 「…、またはログインパスワードが誤っています。(BEEB7012)」, イオン銀行
    // 「(BEEB0017)契約者ID、またはログインパスワードが正しくありません。」
    /(パスワード|暗証|口座番号|店番).*(正しくありません|正しくない|誤り|誤っています|相違|一致しません)|入力内容に誤り/,
    "credentialsRejected",
  ],
  [
    /メンテナンス|サービス時間外|ただいま.*(お取り扱い|ご利用).*できません|混み合って/,
    "institutionUnavailable",
  ],
];

/** The failure a line of text reports, if it is a refusal. */
export function refusalIn(lines: readonly string[]): SyncFailure | undefined {
  for (const line of lines) {
    const found = REFUSALS.find(([pattern]) => pattern.test(line));
    if (found) return found[1];
  }
  return undefined;
}

/**
 * The lines `page` shows, each trimmed. Read at once, not waited for: a page of frames has no
 * <body>.
 */
export const bodyLines = async (page: Page | Frame) =>
  (
    await page
      // biome-ignore lint/performance/useDomNodeTextContent: the lines shown, not hidden help or scripts.
      .evaluate(() => document.body?.innerText ?? "")
      // Mid-navigation, the page has no document to read.
      .catch(() => "")
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Waits after an action for the page to show one of `places`, or a refusal among the lines it did
 * not show before the action. Anything else, until `timeoutMs`, is a page the scraper does not
 * know: siteChanged. A place is a Locator, or a check for one a Locator cannot reach, such as one
 * in whichever frame holds it.
 */
export async function landing<Place extends string>(
  page: Page,
  trace: Trace,
  places: Record<Place, Locator | (() => Promise<boolean>)>,
  act: () => Promise<void>,
  timeoutMs = 30_000,
): Promise<Result<Place, SyncFailure>> {
  // Help text such as "誤って入力するとロックされます" stays on the page before and after.
  const before = new Set(await bodyLines(page));
  await act();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const [place, shown] of Object.entries(places) as [
      Place,
      Locator | (() => Promise<boolean>),
    ][]) {
      if (
        typeof shown === "function"
          ? await shown()
          : await shown.first().isVisible()
      ) {
        return ok(place);
      }
    }
    const refusal = refusalIn(
      (await bodyLines(page)).filter((line) => !before.has(line)),
    );
    if (refusal) return err(refusal);
    await page.waitForTimeout(250);
  }
  return siteChanged(trace, `one of ${Object.keys(places).join(", ")} shown`);
}

/**
 * Asks the User to approve the sign-in in the bank's app by scanning the QR code `qr`. Once the page
 * shows `expired`, the code reads as expired, and the sync stops waiting. Resolves to whether the
 * User said they approved it.
 */
/**
 * The code among `images`, which match it by alt text: the first that is not a 1×1 placeholder,
 * which SMBC's page holds under the same alt ahead of the code.
 */
async function codeAmong(images: Locator): Promise<Locator> {
  const sizes = await images.evaluateAll((all) =>
    all.map((image) => {
      const { naturalWidth, naturalHeight } = image as HTMLImageElement;
      return naturalWidth === 1 && naturalHeight === 1;
    }),
  );
  return images.nth(Math.max(0, sizes.indexOf(false)));
}

export async function askApproval(
  answer: Answer,
  { hint, qr, expired }: { hint: string; qr: Locator; expired?: Locator },
): Promise<boolean> {
  const readQrCode = async () => {
    if (expired && (await expired.isVisible())) return "expired" as const;
    // One deadline for the whole read: the sync looks for the User's answer between reads.
    return imageIn(await codeAmong(qr), 5_000);
  };
  const approved = await answer({
    kind: "approval",
    hint,
    readQrCode: () =>
      readQrCode().catch(() => {
        // Playwright's message may quote the <img>, data: URL and all: a sign-in token.
        throw new Error("The QR code could not be read");
      }),
  });
  return approved === true;
}

/** The picture an `<img>` shows, from its data: URL as banks send QR codes, else as rendered. */
export async function imageIn(
  img: Locator,
  timeout: number,
): Promise<ChallengeImage> {
  const src = (await img.getAttribute("src", { timeout })) ?? "";
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(src);
  return match
    ? {
        contentType: match[1] as string,
        bytes: Uint8Array.from(Buffer.from(match[2] as string, "base64")),
      }
    : {
        contentType: "image/png",
        bytes: await img.screenshot({ timeout }),
      };
}

/** "1,234 円", "-99,999円" or "" as Yen; undefined for anything else. */
export function yenIn(text: string): Yen | undefined {
  const match = /^\s*(-?)([\d,]+)\s*円?\s*$/.exec(text);
  if (!match) return undefined;
  const amount = yen(
    Number(`${match[1]}${(match[2] as string).replaceAll(",", "")}`),
  );
  return amount.ok ? amount.value : undefined;
}

/** A date from its year, month and day as the page shows them; undefined when it is no date. */
export function dateOf(
  year: number | string,
  month: number | string,
  day: number | string,
): CalendarDate | undefined {
  const pad = (n: number | string) => String(n).padStart(2, "0");
  const date = calendarDate(`${year}-${pad(month)}-${pad(day)}`);
  return date.ok ? date.value : undefined;
}

/** The 1st of the month `months` before the month of `date`. */
export function monthsBefore(date: CalendarDate, months: number): CalendarDate {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 - months, 1))
    .toISOString()
    .slice(0, 10) as CalendarDate;
}

/** A Credential Field's digits as typed, full-width ones included. */
export const digitsOf = (value: string | undefined) =>
  (value ?? "").normalize("NFKC").replace(/\D/g, "");

/** A table as the page shows it: each row's cells, th and td alike, as their text. */
export type Grid = string[][];

/** Every table matching `selector`, as a Grid. */
export const tablesIn = (
  page: Page | Frame,
  selector: string,
): Promise<Grid[]> =>
  page.$$eval(selector, (tables) =>
    tables.map((table) =>
      [...table.querySelectorAll("tr")].map((tr) =>
        [...tr.querySelectorAll("th, td")].map((cell) =>
          (cell.textContent ?? "").replace(/\s+/g, " ").trim(),
        ),
      ),
    ),
  );

/** The cell beside `label`, or below it when the label heads a column. */
export function valueBeside(
  tables: readonly Grid[],
  label: string,
): string | undefined {
  for (const table of tables) {
    for (const [r, row] of table.entries()) {
      const c = row.indexOf(label);
      if (c < 0) continue;
      const value = row[c + 1] ?? table[r + 1]?.[c];
      if (value) return value;
    }
  }
  return undefined;
}

/** Each date in `text`, written as YYYY年M月D日 or YYYY/M/D. */
export const datesIn = (text: string): (CalendarDate | undefined)[] =>
  [...text.matchAll(/(\d{4})\s*[年/]\s*(\d{1,2})\s*[月/]\s*(\d{1,2})/g)].map(
    ([, y, m, d]) => dateOf(y as string, m as string, d as string),
  );

/** The first amount in 円 in `text`, a leading minus sign of any width kept. */
export function amountIn(text: string): Yen | undefined {
  const match = /([-－−]?\s*[\d,]+)\s*円/.exec(text);
  return match
    ? yenIn((match[1] as string).replace(/[－−]/, "-").replace(/\s/g, ""))
    : undefined;
}

export const monthStart = (date: CalendarDate) =>
  `${date.slice(0, 8)}01` as CalendarDate;
