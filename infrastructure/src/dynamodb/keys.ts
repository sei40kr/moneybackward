import type {
  AccountId,
  BillingMonth,
  CalendarDate,
  ChallengeId,
  ConnectionId,
  DateRange,
  RequestId,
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
export const statementSk = (accountId: AccountId, month: BillingMonth) =>
  `STATEMENT#${part(accountId)}#${month}`;
/** The one item that holds the version of the User's Offsets (docs/adr/0014). */
export const OFFSETS_SK = "OFFSETS";
/** What the request `requestId` created, so a resend of it creates nothing more. */
export const requestSk = (requestId: RequestId) => `REQUEST#${part(requestId)}`;
export const credentialsSk = (id: ConnectionId) => `CREDENTIALS#${part(id)}`;
/** The one item that holds when the User last changed their password. */
export const PASSWORD_SK = "PASSWORD";
/** One device's Web Push; the ID is minted, never taken from the endpoint. */
export const pushSubscriptionSk = (id: string) =>
  `PUSH_SUBSCRIPTION#${part(id)}`;
/** The one item that holds which ways of notifying the User turned on. */
export const NOTIFICATION_SETTINGS_SK = "NOTIFICATION_SETTINGS";
/** In the Challenge answers table, not the data table (docs/adr/0007). */
export const challengeAnswerSk = (
  connectionId: ConnectionId,
  id: ChallengeId,
) => `ANSWER#${part(connectionId)}#${part(id)}`;

/** GSI1 key of a Transaction, to read it by ID alone. The reader checks it is the caller's. */
export const transactionGsi1 = (id: TransactionId) => ({
  GSI1PK: `TRANSACTION#${part(id)}`,
  GSI1SK: "TRANSACTION",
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

/** `begins_with` prefix for all of one Account's Transactions. */
export const transactionSkPrefix = (accountId: AccountId) =>
  `TRANSACTION#${part(accountId)}#`;

/** `begins_with` prefix for all of one Account's Statements, by month. */
export const statementSkPrefix = (accountId: AccountId) =>
  `STATEMENT#${part(accountId)}#`;

/** `begins_with` prefix for all of one Account's Balances, oldest first. */
export const balanceSkPrefix = (accountId: AccountId) =>
  `BALANCE#${part(accountId)}#`;
