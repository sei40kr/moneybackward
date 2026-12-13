import type { AccountId } from "./account";
import type { Brand } from "./brand";
import { type CalendarDate, type DateRange, includes } from "./calendar-date";
import type { Yen } from "./money";
import { err, ok, type Result } from "./result";

/** The month an issuer names a Statement by, as `YYYY-MM`: 11月請求分 is `YYYY-11`. */
export type BillingMonth = Brand<string, "BillingMonth">;

export const billingMonth = (
  text: string,
): Result<BillingMonth, "invalidMonth"> =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(text)
    ? ok(text as BillingMonth)
    : err("invalidMonth");

/**
 * What a card issuer bills a card Account for one month. A card has one per BillingMonth, which
 * identifies it. It exists only to find an Offset.
 */
export type Statement = {
  accountId: AccountId;
  month: BillingMonth;
  /** What will be debited, as the issuer bills it: positive when the User owes. */
  amount: Yen;
  /** The day the issuer debits it from the bank account it is paid from. */
  debitOn: CalendarDate;
};

/** A Statement as a sync reads it from its card Account's page. */
export type StatementLine = Omit<Statement, "accountId">;

/**
 * Records the Statements a sync read from one card Account. A line replaces the stored Statement
 * of its month when they differ, and a stored Statement debited within `period` that the sync no
 * longer found is removed. Those debited outside `period` are left alone: the issuer no longer
 * shows them, and they still found their Offsets.
 */
export function recordStatements(input: {
  accountId: AccountId;
  /** Every stored Statement of the Account. */
  existing: readonly Statement[];
  /** The debit days the sync read every Statement of. */
  period: DateRange;
  lines: readonly StatementLine[];
}): { saved: Statement[]; removed: Statement[] } {
  const { accountId, existing, period, lines } = input;
  if (existing.some((statement) => statement.accountId !== accountId)) {
    throw new Error("A Statement of another Account was passed");
  }
  if (lines.some((line) => !includes(period, line.debitOn))) {
    throw new Error("A Statement outside the period read was passed");
  }
  if (new Set(lines.map((line) => line.month)).size < lines.length) {
    throw new Error("Two Statements of one month were read");
  }
  const stored = new Map(existing.map((s) => [s.month, s]));
  const saved = lines
    .map((line): Statement => ({ accountId, ...line }))
    .filter((statement) => {
      const before = stored.get(statement.month);
      return (
        before?.amount !== statement.amount ||
        before.debitOn !== statement.debitOn
      );
    });
  const read = new Set(lines.map((line) => line.month));
  const removed = existing.filter(
    (statement) =>
      includes(period, statement.debitOn) && !read.has(statement.month),
  );
  return { saved, removed };
}
