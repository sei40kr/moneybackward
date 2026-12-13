import type {
  Account,
  AccountId,
  Balance,
  CalendarDate,
  ConnectionId,
  DateRange,
  Statement,
  Transaction,
  TransactionId,
  UserId,
} from "@moneybackward/domain";

/** Every User's Accounts. */
export interface Accounts {
  find(userId: UserId, id: AccountId): Promise<Account | undefined>;
  /** All of the User's Accounts. */
  list(userId: UserId): Promise<Account[]>;
  /** The Accounts syncs found under the Connection. */
  ofConnection(userId: UserId, connectionId: ConnectionId): Promise<Account[]>;
  /** Adds the Account, or replaces the one saved under its ID. */
  save(userId: UserId, account: Account): Promise<void>;
  /**
   * Deletes the Account with its Balances, Transactions and Statements, the Account last, so
   * ofConnection finds one that stopped partway.
   */
  remove(userId: UserId, id: AccountId): Promise<void>;
}

/** Every Account's Balance history. */
export interface Balances {
  /** Records a Balance, replacing one recorded for the same Account at the same time. */
  record(userId: UserId, balance: Balance): Promise<void>;
}

/** Every Account's Transactions. */
export interface Transactions {
  /** The Account's Transactions whose current usage date is in `period`, in creation order. */
  inPeriod(
    userId: UserId,
    accountId: AccountId,
    period: DateRange,
  ): Promise<Transaction[]>;
  /** The usage date of the Account's oldest pending Transaction, or undefined when none is. */
  oldestPendingOn(
    userId: UserId,
    accountId: AccountId,
  ): Promise<CalendarDate | undefined>;
  /** The User's Transaction with the ID, when it is the Account's. */
  find(
    userId: UserId,
    accountId: AccountId,
    id: TransactionId,
  ): Promise<Transaction | undefined>;
  /**
   * Adds each Transaction, or replaces the one saved under its ID. Once `signal` aborts, it writes
   * no further Transaction and throws.
   */
  save(
    userId: UserId,
    transactions: readonly Transaction[],
    signal?: AbortSignal,
  ): Promise<void>;
}

/** Every card Account's Statements. */
export interface Statements {
  /** All of the User's Statements. */
  list(userId: UserId): Promise<Statement[]>;
  /** The Account's Statements. */
  ofAccount(userId: UserId, accountId: AccountId): Promise<Statement[]>;
  /**
   * Adds each Statement, or replaces the one of its Account and month. Once `signal` aborts, it
   * writes no further Statement and throws.
   */
  save(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ): Promise<void>;
  /**
   * Deletes each Statement. Deleting one that is gone changes nothing. Once `signal` aborts, it
   * deletes no further Statement and throws.
   */
  remove(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ): Promise<void>;
}

/** Where a User's Offsets stand: every save of them moves it on (docs/adr/0014). */
export type OffsetsVersion = number;

/** The Offsets of a User's Transactions, saved together so that matches made at once converge. */
export interface Offsets {
  version(userId: UserId): Promise<OffsetsVersion>;
  /**
   * Sets each Transaction's Offset as given; nothing else of the Transaction changes. Moves the
   * version on from `version`, with no Transactions as well. Writes only while `version` still
   * stands, and returns false when another save came first or a Transaction no longer exists. Once
   * `signal` aborts, it writes nothing further and throws.
   */
  save(
    userId: UserId,
    transactions: readonly Transaction[],
    version: OffsetsVersion,
    signal?: AbortSignal,
  ): Promise<boolean>;
}
