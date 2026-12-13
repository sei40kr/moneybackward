import {
  type AccountId,
  accountId,
  type CalendarDate,
  connectionId,
  type DateRange,
  type TransactionId,
  transactionId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import {
  newAccountId,
  newChallengeId,
  newConnectionId,
  transactionIdFactory,
} from "./ids";
import {
  balanceSk,
  balanceSkPrefix,
  transactionSk,
  transactionSkBounds,
} from "./keys";

const account = "a1" as AccountId;
const date = (text: string) => text as CalendarDate;
const range = (from: string, to: string): DateRange => ({
  from: date(from),
  to: date(to),
});

describe("Transaction SK bounds", () => {
  const days = [
    "2026-01-30",
    "2026-01-31",
    "2026-02-01",
    "2026-02-15",
    "2026-02-28",
    "2026-03-01",
  ];
  const ids = ["01A", "01Z", "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"];
  const sks = (accountId: string) =>
    days.flatMap((day) =>
      ids.map((id) => ({
        day,
        sk: transactionSk(
          accountId as AccountId,
          date(day),
          id as TransactionId,
        ),
      })),
    );

  it("select exactly the items inside the range, edge days included", () => {
    const { from, to } = transactionSkBounds(
      account,
      range("2026-01-31", "2026-02-28"),
    );
    // Neighbours: an ID that extends this one, and one that sorts just before it.
    const items = [...sks("a1"), ...sks("a10"), ...sks("a1!"), ...sks("a")];
    const selected = items.filter(({ sk }) => from <= sk && sk <= to);
    expect(selected.map(({ sk }) => sk)).toEqual(
      sks("a1")
        .filter(({ day }) => day >= "2026-01-31" && day <= "2026-02-28")
        .map(({ sk }) => sk),
    );
  });

  it("select one day when the range is one day", () => {
    const { from, to } = transactionSkBounds(
      account,
      range("2026-02-15", "2026-02-15"),
    );
    const selected = sks("a1").filter(({ sk }) => from <= sk && sk <= to);
    expect(selected.map(({ day }) => day)).toEqual(ids.map(() => "2026-02-15"));
  });

  it("refuse an ID that would split a key", () => {
    expect(() =>
      transactionSkBounds(
        "a#1" as AccountId,
        range("2026-01-01", "2026-01-02"),
      ),
    ).toThrow();
  });
});

describe("Balance SKs", () => {
  it("sort by time within an Account and stay under its prefix", () => {
    const early = balanceSk(account, new Date("2026-01-01T00:00:00.000Z"));
    const late = balanceSk(account, new Date("2026-01-01T00:00:00.001Z"));
    expect(early < late).toBe(true);
    expect(early.startsWith(balanceSkPrefix(account))).toBe(true);
    expect(
      balanceSk("a10" as AccountId, new Date(0)).startsWith(
        balanceSkPrefix(account),
      ),
    ).toBe(false);
  });
});

describe("transactionIdFactory", () => {
  it("makes IDs that sort in creation order within one millisecond", () => {
    const next = transactionIdFactory(() => 1_700_000_000_000);
    const ids = Array.from({ length: 1000 }, next);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps order across milliseconds", () => {
    let now = 1_700_000_000_000;
    const next = transactionIdFactory(() => now);
    const first = next();
    now += 1;
    expect(first < next()).toBe(true);
  });
});

describe("minted IDs", () => {
  it.each([
    ["Connection", newConnectionId, connectionId],
    ["Account", newAccountId, accountId],
    ["Transaction", transactionIdFactory(), transactionId],
  ])("give a %s an ID the domain parses", (_, mint, parse) => {
    const id = mint();
    expect(parse(id)).toEqual({ ok: true, value: id });
  });

  it("give a Challenge a ULID", () => {
    expect(newChallengeId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});
