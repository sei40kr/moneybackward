import {
  type AccountId,
  type CalendarDate,
  type Credentials,
  matchOffsets,
  type RememberedDevice,
  recordLines,
  recordStatements,
  type TransactionId,
} from "@moneybackward/domain";
import type {
  ChallengeQuestion,
  DeviceMemory,
  ScrapedAccount,
} from "@moneybackward/usecase";
import { describe, expect, it } from "vitest";
import {
  DEMO_CAPTCHA_TEXT,
  DEMO_QR_CODE_LIFETIME_MS,
  DEMO_CARD_LOGIN_ID,
  DEMO_ONE_TIME_PASSWORD,
  DEMO_QUESTION_ANSWER,
  DEMO_REJECTED_LOGIN_ID,
  DEMO_REMEMBERED_DEVICE,
  DemoScraper,
} from "./demo";

const login = (loginId: string) =>
  ({
    signInMethod: "loginId",
    values: { loginId, password: "pw" },
  }) as unknown as Credentials;
/** A device the demo has never seen, which keeps what the demo remembers. */
const newDevice = (): DeviceMemory & { kept: RememberedDevice[] } => {
  const kept: RememberedDevice[] = [];
  return {
    remembered: undefined,
    remember: async (device) => {
      kept.push(device);
    },
    kept,
  };
};
const noChallenge = async () => {
  throw new Error("asked a Challenge");
};

it("reports one bank Account whose lines a sync can record", async () => {
  const now = new Date("2026-12-31T20:00:00Z"); // already 2027-01-01 in Japan
  const result = await new DemoScraper(() => now).scrape(
    login("taro"),
    noChallenge,
    newDevice(),
    undefined,
  );
  if (!result.ok) throw new Error(result.error);
  expect(result.value).toHaveLength(1);
  const account = result.value[0] as ScrapedAccount;
  expect(account.kind).toBe("bank");
  expect(account.period.to).toBe("2027-01-01");
  expect(new Set(account.lines.map((line) => line.status.kind))).toEqual(
    new Set(["posted", "pending"]),
  );

  let next = 0;
  const recorded = recordLines({
    accountId: "a1" as AccountId,
    existing: [],
    period: account.period,
    lines: account.lines,
    newId: () => `t${next++}` as TransactionId,
    now,
  });
  expect(recorded).toHaveLength(account.lines.length);
});

describe.each([
  ["otp-taro", "oneTimePassword", DEMO_ONE_TIME_PASSWORD],
  ["question-taro", "question", DEMO_QUESTION_ANSWER],
  ["captcha-taro", "captcha", DEMO_CAPTCHA_TEXT],
])("a login ID like %s", (loginId, kind, accepted) => {
  const scrape = (given: string | undefined) => {
    const asked: ChallengeQuestion[] = [];
    const result = new DemoScraper().scrape(
      login(loginId),
      async (q) => {
        asked.push(q);
        return given;
      },
      newDevice(),
      undefined,
    );
    return { result, asked };
  };

  it(`asks for a ${kind} with a hint, and reads the Account with the answer`, async () => {
    const { result, asked } = scrape(accepted);
    expect((await result).ok).toBe(true);
    expect(asked).toMatchObject([{ kind, hint: expect.any(String) }]);
  });

  it.each([
    ["a wrong answer", "000000"],
    ["no answer", undefined],
  ])("ends as challengeUnanswered with %s", async (_, given) => {
    expect(await scrape(given).result).toEqual({
      ok: false,
      error: "challengeUnanswered",
    });
  });
});

describe.each([
  ["approval-taro", true],
  ["push-taro", false],
])("a login ID like %s", (loginId, qrCode) => {
  it(`asks for an approval${qrCode ? " by QR code" : ""}, and reads the Account once approved`, async () => {
    const asked: ChallengeQuestion[] = [];
    const result = await new DemoScraper().scrape(
      login(loginId),
      async (q) => {
        asked.push(q);
        return true as never;
      },
      newDevice(),
      undefined,
    );
    expect(result.ok).toBe(true);
    expect(asked).toMatchObject([
      { kind: "approval", hint: expect.any(String) },
    ]);
    expect(asked[0]?.kind === "approval" && !!asked[0].readQrCode).toBe(qrCode);
  });

  it("ends as challengeUnanswered when the User does not approve", async () => {
    expect(
      await new DemoScraper().scrape(
        login(loginId),
        async () => undefined,
        newDevice(),
        undefined,
      ),
    ).toEqual({ ok: false, error: "challengeUnanswered" });
  });
});

it("shows a new QR code once each one's lifetime passes", async () => {
  let now = new Date("2026-12-12T00:00:00Z");
  const codes: string[] = [];
  await new DemoScraper(() => now).scrape(
    login("approval"),
    async (q) => {
      if (q.kind !== "approval" || !q.readQrCode) throw new Error("no QR code");
      for (const after of [0, DEMO_QR_CODE_LIFETIME_MS - 1, 1]) {
        now = new Date(now.getTime() + after);
        const image = await q.readQrCode();
        if (image === "expired")
          throw new Error("the demo's code never expires");
        expect(image.contentType).toBe("image/svg+xml");
        codes.push(new TextDecoder().decode(image.bytes));
      }
      return undefined;
    },
    newDevice(),
    undefined,
  );
  expect(codes[1]).toBe(codes[0]);
  expect(codes[2]).not.toBe(codes[1]);
});

it("rejects a login ID that starts with its rejected prefix, before any Challenge", async () => {
  expect(
    await new DemoScraper().scrape(
      login(`${DEMO_REJECTED_LOGIN_ID}-taro`),
      noChallenge,
      newDevice(),
      undefined,
    ),
  ).toEqual({ ok: false, error: "credentialsRejected" });
});

it("tells a CAPTCHA's letters apart by case", async () => {
  const result = await new DemoScraper().scrape(
    login("captcha"),
    async () => DEMO_CAPTCHA_TEXT.toLowerCase(),
    newDevice(),
    undefined,
  );
  expect(result.ok).toBe(false);
});

it("shows its CAPTCHA as an image that holds the text it accepts", async () => {
  let image: string | undefined;
  await new DemoScraper().scrape(
    login("captcha"),
    async (q) => {
      if (q.kind === "captcha") {
        expect(q.image.contentType).toBe("image/svg+xml");
        image = new TextDecoder().decode(q.image.bytes);
      }
      return undefined;
    },
    newDevice(),
    undefined,
  );
  for (const letter of DEMO_CAPTCHA_TEXT) expect(image).toContain(letter);
});

it("reads a later sync only from the day it is given", async () => {
  const now = new Date("2026-12-31T20:00:00Z"); // already 2027-01-01 in Japan
  const result = await new DemoScraper(() => now).scrape(
    login("taro"),
    noChallenge,
    newDevice(),
    "2026-12-20" as CalendarDate,
  );
  if (!result.ok) throw new Error(result.error);
  const [bank] = result.value;
  expect(bank?.period).toEqual({ from: "2026-12-20", to: "2027-01-01" });
  expect(bank?.lines.map((line) => line.usedOn)).toEqual([
    "2026-12-20",
    "2026-12-27",
    "2026-12-29",
    "2027-01-01",
  ]);
});

it("reports cards whose Statements the demo bank's debits pay, one of them clearly", async () => {
  const now = new Date("2026-12-31T20:00:00Z");
  const scrape = async (loginId: string) => {
    const result = await new DemoScraper(() => now).scrape(
      login(loginId),
      noChallenge,
      newDevice(),
      undefined,
    );
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const cards = await scrape(`${DEMO_CARD_LOGIN_ID}-taro`);
  expect(cards.map((card) => card.kind)).toEqual(["card", "card", "card"]);
  const statements = cards.flatMap((card, i) => {
    if (!card.statements) throw new Error("no Statements");
    return recordStatements({
      accountId: `card${i}` as AccountId,
      existing: [],
      period: card.statements.period,
      lines: card.statements.lines,
    }).saved;
  });

  const [bank] = await scrape("taro");
  if (!bank) throw new Error("no bank");
  let next = 0;
  const transactions = recordLines({
    accountId: "bank" as AccountId,
    existing: [],
    period: bank.period,
    lines: bank.lines,
    newId: () => `t${next++}` as TransactionId,
    now,
  });
  const matched = matchOffsets({ statements, transactions });
  expect(
    matched.map((t) => [t.revisions[0].description, t.offset?.cardAccountId]),
  ).toEqual([["ﾃﾞﾓｶｰﾄﾞ", "card0"]]);
});

describe("a device the demo remembers", () => {
  it("is kept once signed in past the Challenge, and spares the Challenge next time", async () => {
    const first = newDevice();
    const answered = await new DemoScraper().scrape(
      login("otp-taro"),
      async () => DEMO_ONE_TIME_PASSWORD,
      first,
      undefined,
    );
    expect(answered.ok).toBe(true);
    expect(first.kept).toEqual([DEMO_REMEMBERED_DEVICE]);

    const again = newDevice();
    const result = await new DemoScraper().scrape(
      login("otp-taro"),
      noChallenge,
      {
        ...again,
        remembered: DEMO_REMEMBERED_DEVICE,
      },
      undefined,
    );
    expect(result.ok).toBe(true);
  });

  it.each([
    ["Credentials it rejects", `${DEMO_REJECTED_LOGIN_ID}-taro`, noChallenge],
    ["a Challenge left unanswered", "otp-taro", async () => undefined],
  ])("is not kept after %s", async (_, loginId, answer) => {
    const device = newDevice();
    await new DemoScraper().scrape(login(loginId), answer, device, undefined);
    expect(device.kept).toEqual([]);
  });
});
