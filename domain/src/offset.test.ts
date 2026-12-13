import { describe, expect, it } from "vitest";
import {
  type AccountId,
  type BillingMonth,
  type CalendarDate,
  dateRange,
  matchingSpans,
  matchOffsets,
  type Offset,
  type Statement,
  type Transaction,
  type TransactionId,
  type TransactionStatus,
  type Yen,
} from "./index";

const bank = "bank" as AccountId;
const cardA = "cardA" as AccountId;
const cardB = "cardB" as AccountId;
const at = new Date("2026-12-10T06:00:00Z");

const statement = (
  overrides: Partial<{
    accountId: AccountId;
    month: string;
    amount: number;
    debitOn: string;
  }> = {},
): Statement => ({
  accountId: overrides.accountId ?? cardA,
  month: (overrides.month ?? "2026-11") as BillingMonth,
  amount: (overrides.amount ?? 84_230) as Yen,
  debitOn: (overrides.debitOn ?? "2026-12-10") as CalendarDate,
});

const debit = (
  id: string,
  overrides: Partial<{
    amount: number;
    usedOn: string;
    status: TransactionStatus;
    offset: Offset;
    description: string;
  }> = {},
): Transaction => ({
  id: id as TransactionId,
  accountId: bank,
  status: overrides.status ?? { kind: "posted", postedOn: undefined },
  revisions: [
    {
      amount: (overrides.amount ?? -84_230) as Yen,
      usedOn: (overrides.usedOn ?? "2026-12-10") as CalendarDate,
      description: overrides.description ?? "ﾐﾂｲｽﾐﾄﾓｶｰﾄﾞ",
      recordedAt: at,
    },
  ],
  ...(overrides.offset && { offset: overrides.offset }),
});

const paysA: Offset = {
  cardAccountId: cardA,
  month: "2026-11" as BillingMonth,
};

/** The Offset each Transaction ends with, by ID, once the changed ones are saved. */
const offsetsAfter = (
  statements: Statement[],
  transactions: Transaction[],
): Record<string, Offset | undefined> => {
  const changed = new Map(
    matchOffsets({ statements, transactions }).map((t) => [t.id, t]),
  );
  return Object.fromEntries(
    transactions.map((t) => [t.id, (changed.get(t.id) ?? t).offset]),
  );
};

describe("matchOffsets", () => {
  it("matches the one debit of a Statement's amount on its debit day", () => {
    const changed = matchOffsets({
      statements: [statement()],
      transactions: [debit("t1"), debit("t2", { amount: -84_231 })],
    });
    expect(changed).toEqual([{ ...debit("t1"), offset: paysA }]);
  });

  it.each([
    ["on the debit day", "2026-12-10", "2026-12-10", true],
    ["five days after", "2026-12-10", "2026-12-15", true],
    ["six days after", "2026-12-10", "2026-12-16", false],
    // A same-sized ATM withdrawal the day before is the User's spending, not the card's.
    ["a day before", "2026-12-10", "2026-12-09", false],
    ["five days after, past a month end", "2026-11-27", "2026-12-02", true],
    ["six days after, past a month end", "2026-11-27", "2026-12-03", false],
    ["five days after, past a year end", "2026-12-28", "2027-01-02", true],
    ["six days after, past a year end", "2026-12-28", "2027-01-03", false],
    ["five days after, past 28 February", "2027-02-26", "2027-03-03", true],
    ["six days after, past 29 February", "2028-02-26", "2028-03-03", false],
    ["five days after, past 29 February", "2028-02-26", "2028-03-02", true],
    // Saturday 2 May 2026; banks close until Thursday 7 May (6 May stands in for 3 May, a Sunday).
    ["moved past Golden Week", "2026-05-02", "2026-05-07", true],
  ])("matches a debit %s: %s to %s", (_, debitOn, usedOn, matches) => {
    expect(
      offsetsAfter([statement({ debitOn })], [debit("t1", { usedOn })]).t1,
    ).toEqual(matches ? paysA : undefined);
  });

  it("never matches income, a cancelled debit, or a Statement owing nothing or owed money", () => {
    expect(
      offsetsAfter(
        [
          statement(),
          statement({ accountId: cardB, amount: 0 }),
          statement({ accountId: cardB, month: "2026-10", amount: -3_000 }),
        ],
        [
          debit("t1", { amount: 84_230 }),
          debit("t2", { status: { kind: "cancelled" } }),
          debit("t3", { amount: 0 }),
          debit("t4", { amount: 3_000 }),
          debit("t5", { amount: -3_000 }),
        ],
      ),
    ).toEqual({
      t1: undefined,
      t2: undefined,
      t3: undefined,
      t4: undefined,
      t5: undefined,
    });
  });

  it("matches a pending debit as well as a posted one", () => {
    expect(
      offsetsAfter(
        [statement()],
        [debit("t1", { status: { kind: "pending" } })],
      ).t1,
    ).toEqual(paysA);
  });

  it("leaves both unmatched when two debits could pay one Statement", () => {
    expect(
      offsetsAfter(
        [statement()],
        [debit("t1"), debit("t2", { usedOn: "2026-12-11" })],
      ),
    ).toEqual({ t1: undefined, t2: undefined });
  });

  it("leaves both unmatched when one debit could pay two Statements", () => {
    const other = statement({ accountId: cardB, debitOn: "2026-12-09" });
    // t1 is the only candidate of each Statement, but it has two.
    expect(
      offsetsAfter(
        [statement(), other],
        [debit("t1", { usedOn: "2026-12-11" })],
      ),
    ).toEqual({ t1: undefined });
  });

  it("leaves all unmatched when two cards bill the same amount on the same day, paid by two debits", () => {
    expect(
      offsetsAfter(
        [statement(), statement({ accountId: cardB })],
        [debit("t1"), debit("t2")],
      ),
    ).toEqual({ t1: undefined, t2: undefined });
  });

  it("does not let an ambiguous pair block an unrelated match", () => {
    const other = statement({ accountId: cardB, amount: 5_000 });
    expect(
      offsetsAfter(
        [statement(), other],
        [debit("t1"), debit("t2"), debit("t3", { amount: -5_000 })],
      ),
    ).toEqual({
      t1: undefined,
      t2: undefined,
      t3: { cardAccountId: cardB, month: "2026-11" },
    });
  });

  it("removes an Offset that became ambiguous", () => {
    expect(
      offsetsAfter(
        [statement()],
        [debit("t1", { offset: paysA }), debit("t2")],
      ),
    ).toEqual({ t1: undefined, t2: undefined });
  });

  it("keeps the Offset of a debit revised in what matching does not read", () => {
    const revised: Transaction = {
      ...debit("t1", { offset: paysA }),
      status: { kind: "posted", postedOn: "2026-12-11" as CalendarDate },
      revisions: [
        { ...debit("t1", { description: "ﾐﾂｲｽﾐﾄﾓ" }).revisions[0] },
        debit("t1").revisions[0],
      ],
    };
    expect(
      matchOffsets({ statements: [statement()], transactions: [revised] }),
    ).toEqual([]);
  });

  it("removes the Offset of a debit cancelled after it was matched", () => {
    const cancelled = debit("t1", {
      offset: paysA,
      status: { kind: "cancelled" },
    });
    expect(
      matchOffsets({ statements: [statement()], transactions: [cancelled] }),
    ).toEqual([debit("t1", { status: { kind: "cancelled" } })]);
  });

  it("removes the Offset when the Statement is removed or billed anew", () => {
    const matched = debit("t1", { offset: paysA });
    expect(offsetsAfter([], [matched])).toEqual({ t1: undefined });
    expect(offsetsAfter([statement({ amount: 80_000 })], [matched])).toEqual({
      t1: undefined,
    });
  });

  it("moves the Offset to a Statement of the same card billed for a new month", () => {
    expect(
      offsetsAfter(
        [statement({ month: "2026-10" })],
        [debit("t1", { offset: paysA })],
      ).t1,
    ).toEqual({ cardAccountId: cardA, month: "2026-10" });
  });

  it("changes nothing when matched again", () => {
    const statements = [
      statement(),
      statement({ accountId: cardB, amount: 5 }),
    ];
    const transactions = [debit("t1"), debit("t2", { amount: -5 })];
    const changed = new Map(
      matchOffsets({ statements, transactions }).map((t) => [t.id, t]),
    );
    const saved = transactions.map((t) => changed.get(t.id) ?? t);
    expect(matchOffsets({ statements, transactions: saved })).toEqual([]);
  });
});

describe("matchingSpans", () => {
  const day = (text: string) => text as CalendarDate;
  const range = (from: string, to: string) => {
    const made = dateRange(day(from), day(to));
    if (!made.ok) throw new Error(made.error);
    return made.value;
  };

  it("is the ranges themselves when no Statement's window reaches into them", () => {
    expect(
      matchingSpans(
        [statement({ debitOn: "2026-12-30" })],
        [range("2026-12-01", "2026-12-10")],
      ),
    ).toEqual([range("2026-12-01", "2026-12-10")]);
  });

  it("widens by each window that reaches in, and by windows reaching into those", () => {
    // 12-10's window is 12-10..12-15; 12-15's (12-15..12-20) reaches into it, 12-27's does not.
    const statements = ["2026-12-10", "2026-12-15", "2026-12-27"].map(
      (debitOn, i) => statement({ debitOn, month: `2026-0${i + 1}` }),
    );
    expect(
      matchingSpans(statements, [range("2026-12-11", "2026-12-11")]),
    ).toEqual([range("2026-12-10", "2026-12-20")]);
  });

  it("keeps apart ranges that do not meet, and joins those that come to", () => {
    const statements = ["2026-10-10", "2026-11-10", "2026-12-10"].map(
      (debitOn, i) => statement({ debitOn, month: `2026-0${i + 1}` }),
    );
    expect(
      matchingSpans(statements, [
        range("2026-12-12", "2026-12-12"),
        range("2026-10-01", "2026-10-10"),
        range("2026-12-01", "2026-12-10"),
      ]),
    ).toEqual([
      range("2026-10-01", "2026-10-15"),
      range("2026-12-01", "2026-12-15"),
    ]);
  });
});
