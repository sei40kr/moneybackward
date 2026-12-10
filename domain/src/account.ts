import type { Brand } from "./brand";
import type { ConnectionId } from "./connection";
import type { Yen } from "./money";

export type AccountId = Brand<string, "AccountId">;

export const ACCOUNT_KINDS = ["bank", "card", "eMoney"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export type Account = {
  id: AccountId;
  connectionId: ConnectionId;
  kind: AccountKind;
  name: string;
};

/** An amount owed, such as a card's unpaid uses, is negative. */
export type Balance = {
  accountId: AccountId;
  amount: Yen;
  recordedAt: Date;
};
