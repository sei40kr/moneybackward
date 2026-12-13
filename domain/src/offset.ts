import type { AccountId } from "./account";
import {
  addDays,
  type DateRange,
  includes,
  overlaps,
  spanOf,
} from "./calendar-date";
import type { BillingMonth, Statement } from "./statement";
import type { Transaction } from "./transaction";

/** That a bank Transaction pays a card Statement: the Statement's card Account and month. */
export type Offset = { cardAccountId: AccountId; month: BillingMonth };

/**
 * How many days after a Statement's debit day its bank Transaction may fall. A weekend or holidays
 * such as New Year's push a debit later, never earlier (docs/adr/0014).
 */
export const DEBIT_DAYS_AFTER = 5;

/** The Statement's Debit Window: the usage dates a bank Transaction paying it can have. */
export const debitWindow = ({
  debitOn,
}: Pick<Statement, "debitOn">): DateRange => ({
  from: debitOn,
  to: addDays(debitOn, DEBIT_DAYS_AFTER),
});

/**
 * The fewest days to read bank Transactions over so that matching can settle every Offset touching
 * `around`: each range widened by the Debit Window of every Statement it meets, until no other
 * Statement's window reaches into it, and ranges that then meet joined. Each Statement there has
 * every candidate within them, and so has each Transaction there. Apart, oldest first.
 */
export function matchingSpans(
  statements: readonly Statement[],
  around: readonly DateRange[],
): DateRange[] {
  const windows = statements.map(debitWindow);
  let spans = join(around);
  for (let grew = true; grew;) {
    const wider = join([
      ...spans,
      ...windows.filter((w) => spans.some((span) => overlaps(w, span))),
    ]);
    grew = wider.some(
      (span, i) => span.from !== spans[i]?.from || span.to !== spans[i]?.to,
    );
    spans = wider;
  }
  return spans;
}

/** The ranges with every two that share a day joined, oldest first. */
function join(ranges: readonly DateRange[]): DateRange[] {
  const joined: DateRange[] = [];
  for (const range of [...ranges].sort((a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : 0,
  )) {
    const last = joined.at(-1);
    if (last && overlaps(last, range)) {
      joined[joined.length - 1] = spanOf([last, range]) as DateRange;
    } else joined.push(range);
  }
  return joined;
}

/**
 * Matches bank Transactions to card Statements of one User, and returns the Transactions whose
 * Offset this changes, to be saved. A Transaction pays a Statement when it is the Statement's one
 * candidate and the Statement is its one: never a guess between two. A candidate is a debit of
 * the Statement's amount, not cancelled, within its Debit Window. It is decided afresh on the
 * Transactions' current contents and status every time, so a revised, cancelled or removed side
 * loses its Offset, and matching again changes nothing.
 *
 * `transactions` must be every bank Transaction with a usage date in spans matchingSpans gave, and
 * `statements` every Statement whose Debit Window reaches into them.
 */
export function matchOffsets(input: {
  statements: readonly Statement[];
  transactions: readonly Transaction[];
}): Transaction[] {
  const { statements, transactions } = input;
  const debits = new Map<number, Transaction[]>();
  for (const transaction of transactions) {
    if (transaction.status.kind === "cancelled") continue;
    const { amount } = transaction.revisions[0];
    debits.set(amount, [...(debits.get(amount) ?? []), transaction]);
  }
  /** Each Statement's candidates, and each Transaction's. */
  const paying = new Map<Statement, Transaction[]>();
  const paid = new Map<Transaction, Statement[]>();
  for (const statement of statements) {
    if (statement.amount <= 0) continue;
    const window = debitWindow(statement);
    const found = (debits.get(-statement.amount) ?? []).filter((t) =>
      includes(window, t.revisions[0].usedOn),
    );
    paying.set(statement, found);
    for (const t of found) paid.set(t, [...(paid.get(t) ?? []), statement]);
  }
  const changed: Transaction[] = [];
  for (const transaction of transactions) {
    const [only, ...others] = paid.get(transaction) ?? [];
    const offset =
      only && others.length === 0 && paying.get(only)?.length === 1
        ? { cardAccountId: only.accountId, month: only.month }
        : undefined;
    if (!sameOffset(transaction.offset, offset)) {
      const { offset: _, ...rest } = transaction;
      changed.push(offset ? { ...rest, offset } : rest);
    }
  }
  return changed;
}

const sameOffset = (a: Offset | undefined, b: Offset | undefined) =>
  a?.cardAccountId === b?.cardAccountId && a?.month === b?.month;
