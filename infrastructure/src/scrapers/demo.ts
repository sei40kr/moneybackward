import {
  type BillingMonth,
  type CalendarDate,
  type Credentials,
  err,
  ok,
  type RememberedDevice,
  type StatementLine,
  type TransactionLine,
  type Yen,
} from "@moneybackward/domain";
import type {
  ChallengeQuestion,
  DeviceMemory,
  ScrapedAccount,
  Scraper,
} from "@moneybackward/usecase";

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** The one-time password the demo asks for when the login ID starts with "otp". */
export const DEMO_ONE_TIME_PASSWORD = "123456";
/** The answer the demo takes to the question it asks when the login ID starts with "question". */
export const DEMO_QUESTION_ANSWER = "742";
/** The text of the CAPTCHA the demo shows when the login ID starts with "captcha". */
export const DEMO_CAPTCHA_TEXT = "Mk7pQ";

const CAPTCHA_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64" viewBox="0 0 200 64">
<rect width="200" height="64" fill="#f1efe8"/>
<path d="M0 40 C50 10 120 60 200 22" stroke="#9a9488" stroke-width="2" fill="none"/>
<g font-family="monospace" font-size="38" fill="#2b2a27">
${[...DEMO_CAPTCHA_TEXT].map((c, i) => `<text x="${20 + i * 34}" y="46" transform="rotate(${[-12, 8, -5, 14, -9][i]} ${32 + i * 34} 34)">${c}</text>`).join("\n")}
</g>
</svg>`;

/** How long each QR code the demo shows for a login ID starting with "approval" lasts. */
export const DEMO_QR_CODE_LIFETIME_MS = 30_000;

/**
 * A QR code's look, different for each `generation`: no real code, as nothing scans it. Its
 * corners hold a QR code's three finder patterns, and its foot the generation's number.
 */
function demoQrCode(generation: number): string {
  const size = 21;
  const corners = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];
  // Within a corner's 8 × 8: its finder pattern, dark but for the ring 2 from its center.
  const corner = (x: number, y: number) =>
    corners
      .map(([cx = 0, cy = 0]) => [x - cx, y - cy] as const)
      .find(([dx, dy]) => dx >= -1 && dy >= -1 && dx <= 7 && dy <= 7);
  let seed = generation * 7919 + 17;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const cells: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const near = corner(x, y);
      const dark = near
        ? near.every((d) => d >= 0 && d <= 6) &&
          Math.max(Math.abs(near[0] - 3), Math.abs(near[1] - 3)) !== 2
        : random() < 0.5;
      if (dark)
        cells.push(`<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="275" viewBox="0 0 25 27.5">
<rect width="25" height="27.5" fill="#fff"/>
<g fill="#111">${cells.join("")}</g>
<text x="12.5" y="26.5" font-family="sans-serif" font-size="2" text-anchor="middle" fill="#555">デモ #${generation + 1}</text>
</svg>`;
}

/**
 * The Challenge the demo raises for a login ID, and the answer it accepts: how dev and the tests
 * see one through. Only dev offers the demo Institution.
 */
function demoChallenge(
  credentials: Credentials,
  now: () => Date,
): { question: ChallengeQuestion; accepts: string | true } | undefined {
  const loginId = credentials.values.loginId ?? "";
  if (loginId.startsWith("approval")) {
    const shownAt = now().getTime();
    return {
      question: {
        kind: "approval",
        hint: "デモ銀行アプリの「QRコード読み取り」で読み取り、ログインを承認してください。",
        // A fresh code each DEMO_QR_CODE_LIFETIME_MS, as SMBCセーフティパス's expires and is renewed.
        readQrCode: async () => ({
          bytes: new TextEncoder().encode(
            demoQrCode(
              Math.floor(
                (now().getTime() - shownAt) / DEMO_QR_CODE_LIFETIME_MS,
              ),
            ),
          ),
          contentType: "image/svg+xml",
        }),
      },
      accepts: true,
    };
  }
  if (loginId.startsWith("push")) {
    return {
      question: {
        kind: "approval",
        hint: "デモ銀行アプリに届いた通知を開き、ログインを承認してください。",
      },
      accepts: true,
    };
  }
  if (loginId.startsWith("otp")) {
    return {
      question: {
        kind: "oneTimePassword",
        hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
      },
      accepts: DEMO_ONE_TIME_PASSWORD,
    };
  }
  if (loginId.startsWith("question")) {
    return {
      question: {
        kind: "question",
        hint: "カード裏面に印字されているセキュリティコード（3桁）を入力してください。",
      },
      accepts: DEMO_QUESTION_ANSWER,
    };
  }
  if (loginId.startsWith("captcha")) {
    return {
      question: {
        kind: "captcha",
        hint: "大文字と小文字を区別します。",
        image: {
          bytes: new TextEncoder().encode(CAPTCHA_SVG),
          contentType: "image/svg+xml",
        },
      },
      accepts: DEMO_CAPTCHA_TEXT,
    };
  }
  return undefined;
}

/**
 * The browser state the demo keeps once signed in, as a bank's cookie for a device it was told to
 * remember. Given it back, the demo asks no Challenge.
 */
export const DEMO_REMEMBERED_DEVICE = JSON.stringify({
  cookies: [{ name: "demo_device", value: "remembered" }],
  origins: [],
}) as RememberedDevice;

/** The prefix of a login ID the demo rejects, as an Institution rejects a wrong password. */
export const DEMO_REJECTED_LOGIN_ID = "reject";

/** What a login ID holds for the demo to report its card issuer's Accounts instead of its bank's. */
export const DEMO_CARD_LOGIN_ID = "card";

/**
 * The demo Institution signs in nowhere: it accepts any Credentials but a login ID starting with
 * DEMO_REJECTED_LOGIN_ID, after a Challenge for some login IDs (demoChallenge): "otp", "question",
 * "captcha", "approval" (by QR code) and "push" (an approval without one). A wrong answer ends
 * the sync as challengeUnanswered, as an Institution that sends the User back to its login does.
 * Once signed in it remembers its device, and asks no Challenge of a device it remembers.
 *
 * It reports one fixed bank Account, or for a login ID holding DEMO_CARD_LOGIN_ID three cards with
 * their Statements. Connect one of each to see Offsets: the bank's debits pay one Statement
 * clearly, and the rest are the cases matching must leave alone (demoCards).
 */
export class DemoScraper implements Scraper {
  constructor(private readonly now: () => Date = () => new Date()) {}

  async scrape(
    credentials: Credentials,
    answer: (question: ChallengeQuestion) => Promise<string | undefined>,
    device: DeviceMemory,
    readFrom: CalendarDate | undefined,
  ): ReturnType<Scraper["scrape"]> {
    if ((credentials.values.loginId ?? "").startsWith(DEMO_REJECTED_LOGIN_ID)) {
      return err("credentialsRejected");
    }
    const challenge =
      device.remembered === DEMO_REMEMBERED_DEVICE
        ? undefined
        : demoChallenge(credentials, this.now);
    if (challenge && (await answer(challenge.question)) !== challenge.accepts) {
      return err("challengeUnanswered");
    }
    await device.remember(DEMO_REMEMBERED_DEVICE);
    const daysAgo = daysBefore(this.now());
    const from = (accounts: ScrapedAccount[]) =>
      ok(accounts.map((account) => readingFrom(account, readFrom)));
    if ((credentials.values.loginId ?? "").includes(DEMO_CARD_LOGIN_ID)) {
      return from(demoCards(daysAgo));
    }
    const posted = (
      days: number,
      amount: number,
      description: string,
    ): TransactionLine => ({
      usedOn: daysAgo(days),
      amount: amount as Yen,
      description,
      status: { kind: "posted", postedOn: daysAgo(days) },
    });
    return from([
      {
        key: "demo-1234567",
        kind: "bank" as const,
        name: "普通預金",
        balance: 1_234_567 as Yen,
        period: { from: daysAgo(45), to: daysAgo(0) },
        lines: [
          // Two debits that could each pay デモゴールド's earlier Statement.
          posted(40, -12_000, "ﾃﾞﾓｺﾞｰﾙﾄﾞ"),
          posted(38, -12_000, "ﾌﾘｺﾐ ｻﾄｳ ﾊﾅｺ"),
          posted(25, 285_000, "ｷﾕｳﾖ ﾃﾞﾓｼｮｳｼﾞ(ｶ"),
          posted(20, -48_210, "ﾃﾞﾓｶｰﾄﾞ"),
          posted(12, -20_000, "ATM"),
          posted(5, -15_000, "ﾌﾘｺﾐ ﾔﾏﾀﾞ ﾀﾛｳ"),
          // One debit that could pay デモゴールド's or デモプラチナ's latest Statement.
          posted(3, -7_700, "ｶｰﾄﾞ"),
          {
            usedOn: daysAgo(0),
            amount: -648 as Yen,
            description: "ﾃﾞﾋﾞｯﾄ ﾃﾞﾓﾏｰﾄ",
            status: { kind: "pending" as const },
          },
        ],
      },
    ]);
  }
}

/** The Account as read from `readFrom`, when that is later than the first day the demo keeps. */
function readingFrom(
  account: ScrapedAccount,
  readFrom: CalendarDate | undefined,
): ScrapedAccount {
  // `YYYY-MM-DD` sorts as text in date order.
  if (readFrom === undefined || readFrom <= account.period.from) return account;
  return {
    ...account,
    period: { ...account.period, from: readFrom },
    lines: account.lines.filter((line) => line.usedOn >= readFrom),
  };
}

/** The day `days` before `now` on the Japanese calendar; negative for days after it. */
function daysBefore(now: Date) {
  return (days: number) =>
    // The slice of an ISO instant is always a valid YYYY-MM-DD.
    new Date(now.getTime() + JST_OFFSET_MS - days * DAY_MS)
      .toISOString()
      .slice(0, 10) as CalendarDate;
}

/**
 * Three cards, each Statement billed for the month before its debit day. With the demo bank:
 * デモカード's earlier Statement has one clear debit and its next one none yet; デモゴールド's
 * earlier one has two candidate debits; and one debit could pay デモゴールド's or デモプラチナ's
 * latest Statement. A card's Statements are at least 31 days apart, so their months differ.
 */
function demoCards(daysAgo: (days: number) => CalendarDate): ScrapedAccount[] {
  const statement = (days: number, amount: number): StatementLine => {
    const debitOn = daysAgo(days);
    const [year, month] = debitOn.split("-").map(Number) as [number, number];
    return {
      month: new Date(Date.UTC(year, month - 2, 1))
        .toISOString()
        .slice(0, 7) as BillingMonth,
      amount: amount as Yen,
      debitOn,
    };
  };
  const use = (days: number, amount: number, description: string) => ({
    usedOn: daysAgo(days),
    amount: amount as Yen,
    description,
    status: { kind: "posted" as const, postedOn: daysAgo(days - 2) },
  });
  const card = (
    key: string,
    name: string,
    balance: number,
    lines: TransactionLine[],
    statements: StatementLine[],
  ): ScrapedAccount => ({
    key,
    kind: "card",
    name,
    balance: balance as Yen,
    period: { from: daysAgo(30), to: daysAgo(0) },
    lines,
    statements: {
      period: { from: daysAgo(60), to: daysAgo(-30) },
      lines: statements,
    },
  });
  return [
    card(
      "demo-card-a",
      "デモカード",
      -31_500,
      [use(18, -1_590, "NETFLIX.COM"), use(9, -29_910, "ﾃﾞﾓﾃﾞﾝｷ")],
      [statement(20, 48_210), statement(-15, 31_500)],
    ),
    card(
      "demo-card-b",
      "デモゴールド",
      -4_300,
      [use(6, -4_300, "ﾃﾞﾓｽｰﾊﾟｰ")],
      [statement(40, 12_000), statement(4, 7_700)],
    ),
    card("demo-card-c", "デモプラチナ", 0, [], [statement(3, 7_700)]),
  ];
}
