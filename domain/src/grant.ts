import type { AccountId } from "./account";
import type { Brand } from "./brand";
import type { UserId } from "./user";

export type ClientId = Brand<string, "ClientId">;

export const CLIENT_KINDS = ["confidential", "public"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

export type Client = {
  id: ClientId;
  /** The only User who can grant this Client access. */
  userId: UserId;
  name: string;
  kind: ClientKind;
  redirectUris: readonly string[];
};

export const SCOPES = [
  "accounts",
  "balances",
  "transactions",
  "connectionStatus",
] as const;
export type Scope = (typeof SCOPES)[number];

export type Grant = {
  userId: UserId;
  clientId: ClientId;
  scopes: ReadonlySet<Scope>;
  accounts: GrantedAccounts;
};

export type GrantedAccounts =
  /** Every Account of the User, including those found later. */
  | { kind: "all" }
  /** Only these Accounts, fixed when the Grant was given. */
  | { kind: "chosen"; ids: ReadonlySet<AccountId> };

/** `ownerId` is the User the Account belongs to. */
export function canRead(
  grant: Grant,
  scope: Exclude<Scope, "connectionStatus">,
  accountId: AccountId,
  ownerId: UserId,
): boolean {
  return grant.scopes.has(scope) && covers(grant, accountId, ownerId);
}

/** `ownerId` is the User the Connection belongs to, and `accountIds` the Accounts it holds. */
export function canReadConnectionStatus(
  grant: Grant,
  accountIds: Iterable<AccountId>,
  ownerId: UserId,
): boolean {
  return (
    grant.scopes.has("connectionStatus") &&
    [...accountIds].some((id) => covers(grant, id, ownerId))
  );
}

function covers(grant: Grant, accountId: AccountId, ownerId: UserId): boolean {
  if (ownerId !== grant.userId) return false;
  return grant.accounts.kind === "all" || grant.accounts.ids.has(accountId);
}
