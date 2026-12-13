import type { AccountId } from "./account";
import type { Brand } from "./brand";
import { type CalendarDate, type DateRange, includes } from "./calendar-date";
import type { Yen } from "./money";
import type { Offset } from "./offset";
import { err, ok, type Result } from "./result";
import { isUlid } from "./ulid";

/** A ULID; those of one Account sort in the order its Transactions were created. */
export type TransactionId = Brand<string, "TransactionId">;

export const transactionId = (
  value: string,
): Result<TransactionId, "invalidId"> =>
  isUlid(value) ? ok(value as TransactionId) : err("invalidId");

/** Where a Transaction stands at the institution now. Only a posted one has a posting date. */
export type TransactionStatus =
  | { kind: "pending" }
  | { kind: "posted"; postedOn: CalendarDate | undefined }
  | { kind: "cancelled" };

/** What a Revision records: the contents, apart from where the Transaction stands. */
export type TransactionContents = {
  amount: Yen;
  usedOn: CalendarDate;
  description: string;
};

/** One line of an Account's transaction list, as a sync reads it. */
export type TransactionLine = TransactionContents & {
  status: TransactionStatus;
};

/** Contents as a sync recorded them. */
export type Revision = TransactionContents & { recordedAt: Date };

export type Transaction = {
  id: TransactionId;
  accountId: AccountId;
  status: TransactionStatus;
  /** Newest first; the first is the current contents. */
  revisions: readonly [Revision, ...Revision[]];
  /** The card Statement a bank Transaction pays, once matching found it (matchOffsets). */
  offset?: Offset;
};

/**
 * Records the lines a sync read from one Account and returns the Transactions it created or
 * revised, to be saved. Each line is a Presumed Match for an existing Transaction with the same
 * usage date and amount, paired oldest first; a line with none becomes a new Transaction. A pending
 * Transaction in `period` that no line matched is cancelled. Transactions outside `period` are
 * left alone, since the sync did not read their usage dates.
 */
export function recordLines(input: {
  accountId: AccountId;
  /** The Account's Transactions, in the order they were created. */
  existing: readonly Transaction[];
  /** The usage dates the sync read every line of. */
  period: DateRange;
  /** Oldest first, whatever order the institution lists them in. */
  lines: readonly TransactionLine[];
  newId: () => TransactionId;
  now: Date;
}): Transaction[] {
  const { accountId, existing, period, lines, newId, now } = input;
  if (existing.some((transaction) => transaction.accountId !== accountId)) {
    throw new Error("A Transaction of another Account was passed");
  }
  if (lines.some((line) => !includes(period, line.usedOn))) {
    throw new Error("A line outside the period read was passed");
  }

  const key = (contents: TransactionContents) =>
    `${contents.usedOn}|${contents.amount}`;
  const unmatched = new Map<string, Transaction[]>();
  for (const transaction of existing) {
    const current = transaction.revisions[0];
    if (!includes(period, current.usedOn)) continue;
    const k = key(current);
    unmatched.set(k, [...(unmatched.get(k) ?? []), transaction]);
  }

  const recorded: Transaction[] = [];
  const keep = (before: Transaction, after: Transaction) => {
    if (after !== before) recorded.push(after);
  };
  for (const line of lines) {
    const transaction = unmatched.get(key(line))?.shift();
    if (transaction) keep(transaction, revise(transaction, line, now));
    else {
      const { status, ...contents } = line;
      recorded.push({
        id: newId(),
        accountId,
        status,
        revisions: [{ ...contents, recordedAt: now }],
      });
    }
  }
  for (const transaction of [...unmatched.values()].flat()) {
    keep(transaction, cancelIfPending(transaction));
  }
  return recorded;
}

/** Takes the line's status, and adds a Revision when its contents differ from the current ones. */
function revise(
  transaction: Transaction,
  line: TransactionLine,
  now: Date,
): Transaction {
  const { status, ...contents } = line;
  const { recordedAt: _, ...current } = transaction.revisions[0];
  const revisions: Transaction["revisions"] = sameFields(current, contents)
    ? transaction.revisions
    : [{ ...contents, recordedAt: now }, ...transaction.revisions];
  return sameFields(transaction.status, status) &&
    revisions === transaction.revisions
    ? transaction
    : { ...transaction, status, revisions };
}

function cancelIfPending(transaction: Transaction): Transaction {
  return transaction.status.kind === "pending"
    ? { ...transaction, status: { kind: "cancelled" } }
    : transaction;
}

function sameFields(a: object, b: object): boolean {
  const left: Record<string, unknown> = { ...a };
  const right: Record<string, unknown> = { ...b };
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key] === right[key]);
}
