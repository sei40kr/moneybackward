import type { Brand } from "./brand";
import type { ConnectionId } from "./connection";
import type { Yen } from "./money";
import { err, ok, type Result } from "./result";
import { isUlid } from "./ulid";

/** A ULID, minted the first time a sync finds the Account. */
export type AccountId = Brand<string, "AccountId">;

export const accountId = (value: string): Result<AccountId, "invalidId"> =>
  isUlid(value) ? ok(value as AccountId) : err("invalidId");

export const ACCOUNT_KINDS = ["bank", "card", "eMoney"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export type Account = {
  id: AccountId;
  connectionId: ConnectionId;
  /**
   * HMAC of the Institution's own key for the Account, often an account number, under a secret only
   * the sync can use; the key itself is never stored. A sync finds the Account again by it.
   */
  institutionKeyMac: string;
  kind: AccountKind;
  name: string;
};

/** An amount owed, such as a card's unpaid uses, is negative. */
export type Balance = {
  accountId: AccountId;
  amount: Yen;
  recordedAt: Date;
};
