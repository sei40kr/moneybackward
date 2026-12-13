import type { Result } from "./result";

export type AccountKind = "bank" | "card" | "eMoney";

/** A bank account, card or e-money balance a sync found under a Connection. */
export type Account = {
  readonly id: string;
  readonly connectionId: string;
  readonly kind: AccountKind;
  /** As the Institution names it. */
  readonly name: string;
};

/** Where a Transaction stands at the Institution now. */
export type TransactionStatus =
  | { readonly kind: "pending" | "cancelled" }
  /** `postedOn` once the Institution shows it. */
  | { readonly kind: "posted"; readonly postedOn: string | null };

/** One version of a Transaction's contents, as a sync recorded it. */
export type Revision = {
  /** Whole yen: income is positive, spending negative. */
  readonly amount: number;
  /** `YYYY-MM-DD` on the Japanese calendar. */
  readonly usedOn: string;
  /** As the Institution showed it. */
  readonly description: string;
  /** When the sync that recorded it began. */
  readonly recordedAt: Date;
};

/** That a bank Transaction pays a card's Statement, so it is not spending: カード引き落とし. */
export type Offset = {
  /** The card Account whose Statement it pays. */
  readonly cardAccountId: string;
  /** The month the issuer names the Statement by, as `YYYY-MM`: 11月請求分. */
  readonly month: string;
};

export type Transaction = {
  readonly id: string;
  readonly status: TransactionStatus;
  /** Newest first; the first holds the current contents. */
  readonly revisions: readonly [Revision, ...Revision[]];
  readonly offset: Offset | null;
};

/** Every day from `from` to `to`, both included, as `YYYY-MM-DD`. */
export type Period = { readonly from: string; readonly to: string };

/** The signed-in User's Accounts, and each one's Transactions. */
export interface AccountsPort {
  list(): Promise<Result<Account[], "failed">>;
  /**
   * The Account's Transactions used within `period`: the latest usage date first, and the newest
   * Transaction first within a day. None for an Account the User does not hold.
   */
  transactions(
    accountId: string,
    period: Period,
  ): Promise<Result<Transaction[], "failed">>;
  /** One Transaction of the Account found under the Connection; null when the User holds no such one. */
  transaction(
    connectionId: string,
    accountId: string,
    id: string,
  ): Promise<Result<Transaction | null, "failed">>;
}
