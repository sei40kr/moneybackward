import { describe, expect, it } from "vitest";
import type { Revision, Transaction } from "./ports";
import {
  currentMonth,
  history,
  statementLabel,
  jstDay,
  monthLabel,
  monthPeriod,
  parseMonth,
  shiftMonth,
  shortDay,
  shortId,
  shortStamp,
  yen,
} from "./transactions";

describe("months", () => {
  it("takes the day and the month on the Japanese calendar", () => {
    const newYearInJapan = new Date("2026-12-31T15:00:00Z");
    expect(jstDay(newYearInJapan)).toBe("2027-01-01");
    expect(currentMonth(newYearInJapan)).toBe("2027-01");
    expect(jstDay(new Date("2026-12-31T14:59:59Z"))).toBe("2026-12-31");
  });

  it("covers every day of a month, leap days included", () => {
    expect(monthPeriod("2026-12")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(monthPeriod("2028-02")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(monthPeriod("2026-02").to).toBe("2026-02-28");
  });

  it("steps across years", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthLabel("2027-01")).toBe("2027年1月");
  });

  it("reads only a YYYY-MM month from the address", () => {
    expect(parseMonth("2026-12")).toBe("2026-12");
    for (const text of ["2026-13", "2026-1", "2026-12-01", "", null]) {
      expect(parseMonth(text)).toBeNull();
    }
  });
});

describe("display", () => {
  it("groups yen and writes spending with a minus sign", () => {
    expect(yen(-3_480)).toBe("−3,480");
    expect(yen(285_000)).toBe("285,000");
    expect(yen(-648)).toBe("−648");
  });

  it("shows a time in Japan, whatever the device's zone", () => {
    expect(shortStamp(new Date("2026-12-09T21:05:00Z"))).toBe("12/10 06:05");
    expect(shortStamp(new Date("2026-12-31T15:00:00Z"))).toBe("01/01 00:00");
  });

  it("shortens a day and an ID", () => {
    expect(shortDay("2026-12-06")).toBe("12/06");
    expect(shortId("01JF4CK3QW8E7Y2R5N0ZT9T9WD")).toBe("01JF4C…T9WD");
  });
});

describe("history", () => {
  const revision = (description: string, at: string): Revision => ({
    amount: -3_480,
    usedOn: "2026-12-06",
    description,
    recordedAt: new Date(at),
  });

  it("numbers the Revisions and says what each changed", () => {
    const transaction: Transaction = {
      id: "t",
      offset: null,
      status: { kind: "posted", postedOn: "2026-12-10" },
      revisions: [
        revision("AMAZON.CO.JP", "2026-12-09T21:05:00Z"),
        revision("ｱﾏｿﾞﾝ", "2026-12-06T21:04:00Z"),
      ],
    };
    expect(history(transaction)).toEqual([
      {
        version: 2,
        title: "加盟店名を更新",
        changes: ["「ｱﾏｿﾞﾝ」→「AMAZON.CO.JP」"],
        recordedAt: new Date("2026-12-09T21:05:00Z"),
      },
      {
        version: 1,
        title: "最初の取得",
        changes: [],
        recordedAt: new Date("2026-12-06T21:04:00Z"),
      },
    ]);
  });

  it("names every field a Revision changed", () => {
    const [newest] = history({
      id: "t",
      offset: null,
      status: { kind: "pending" },
      revisions: [
        { ...revision("B", "2026-12-02T00:00:00Z"), amount: -1_000 },
        revision("A", "2026-12-01T00:00:00Z"),
      ],
    });
    expect(newest?.title).toBe("加盟店名・金額を更新");
    expect(newest?.changes).toEqual(["「A」→「B」", "「−3,480」→「−1,000」"]);
  });
});

it("names the Statement an Offset pays by the card and its billing month", () => {
  expect(statementLabel("個人用カード", "2026-11")).toBe(
    "個人用カード 11月請求分",
  );
  expect(statementLabel("デモカード", "2027-01")).toBe("デモカード 1月請求分");
});
