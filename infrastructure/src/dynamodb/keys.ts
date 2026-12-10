import type {
  AccountId,
  CalendarDate,
  ClientId,
  ConnectionId,
  DateRange,
  TransactionId,
  UserId,
} from "@moneybackward/domain";

/** `#` separates key parts, so an ID holding one would make two keys collide. */
const part = (id: string): string => {
  if (id.includes("#")) throw new Error(`ID "${id}" contains "#"`);
  return id;
};

export const userPk = (userId: UserId) => `USER#${part(userId)}`;
export const connectionSk = (id: ConnectionId) => `CONNECTION#${part(id)}`;
export const accountSk = (id: AccountId) => `ACCOUNT#${part(id)}`;
export const balanceSk = (accountId: AccountId, recordedAt: Date) =>
  `BALANCE#${part(accountId)}#${recordedAt.toISOString()}`;
export const transactionSk = (
  accountId: AccountId,
  usedOn: CalendarDate,
  id: TransactionId,
) => `TRANSACTION#${part(accountId)}#${usedOn}#${part(id)}`;
export const clientSk = (id: ClientId) => `CLIENT#${part(id)}`;
export const grantSk = (id: ClientId) => `GRANT#${part(id)}`;
/** Reserved for the encrypted credentials item; no codec yet. */
export const credentialsSk = (id: ConnectionId) => `CREDENTIALS#${part(id)}`;

/** GSI1 key of a Client, to find it by client_id without knowing its User. */
export const clientGsi1 = (id: ClientId) => ({
  GSI1PK: clientSk(id),
  GSI1SK: "CLIENT",
});

/**
 * `BETWEEN` bounds, both ends included, for one Account's Transactions over `range`.
 * `$` sorts right after `#`, so the end covers every Transaction of the last day.
 */
export const transactionSkBounds = (
  accountId: AccountId,
  range: DateRange,
) => ({
  from: `TRANSACTION#${part(accountId)}#${range.from}#`,
  to: `TRANSACTION#${part(accountId)}#${range.to}$`,
});

/** `begins_with` prefix for all of one Account's Balances, oldest first. */
export const balanceSkPrefix = (accountId: AccountId) =>
  `BALANCE#${part(accountId)}#`;
