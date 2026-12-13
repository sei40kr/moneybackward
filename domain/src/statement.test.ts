import { describe, expect, it } from "vitest";
import {
  type AccountId,
  type BillingMonth,
  billingMonth,
  type CalendarDate,
  recordStatements,
  type Statement,
  type StatementLine,
  type Yen,
} from "./index";

const card = "card" as AccountId;
const line = (
  month: string,
  amount: number,
  debitOn: string,
): StatementLine => ({
  month: month as BillingMonth,
  amount: amount as Yen,
  debitOn: debitOn as CalendarDate,
});
const stored = (l: StatementLine): Statement => ({ accountId: card, ...l });
const period = {
  from: "2026-10-01" as CalendarDate,
  to: "2026-12-31" as CalendarDate,
};

describe("recordStatements", () => {
  it("saves new and changed Statements, and only those", () => {
    const october = line("2026-10", 1_000, "2026-11-10");
    const november = line("2026-11", 2_000, "2026-12-10");
    expect(
      recordStatements({
        accountId: card,
        existing: [stored(october), stored(november)],
        period,
        lines: [october, { ...november, amount: 2_500 as Yen }],
      }),
    ).toEqual({
      saved: [stored({ ...november, amount: 2_500 as Yen })],
      removed: [],
    });
  });

  it("removes a Statement debited in the period read that the sync no longer found", () => {
    const gone = stored(line("2026-10", 1_000, "2026-11-10"));
    const old = stored(line("2026-08", 1_000, "2026-09-10"));
    expect(
      recordStatements({
        accountId: card,
        existing: [gone, old],
        period,
        lines: [],
      }),
    ).toEqual({ saved: [], removed: [gone] });
  });

  it("refuses two Statements of one month, or one outside the period", () => {
    const november = line("2026-11", 2_000, "2026-12-10");
    expect(() =>
      recordStatements({
        accountId: card,
        existing: [],
        period,
        lines: [november, november],
      }),
    ).toThrow();
    expect(() =>
      recordStatements({
        accountId: card,
        existing: [],
        period,
        lines: [line("2027-01", 1, "2027-02-10")],
      }),
    ).toThrow();
  });
});

it("reads a billing month", () => {
  expect(billingMonth("2026-11").ok).toBe(true);
  expect(billingMonth("2026-13").ok).toBe(false);
  expect(billingMonth("2026-1").ok).toBe(false);
});
