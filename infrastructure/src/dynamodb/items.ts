import {
  type Account,
  ACCOUNT_KINDS,
  type AccountId,
  type Balance,
  billingMonth,
  CHALLENGE_KINDS,
  type Challenge,
  type ChallengeId,
  type Connection,
  type ConnectionId,
  type ConnectionStatus,
  FAILURE_REASONS,
  type FailureReason,
  INSTITUTIONS,
  PAUSE_REASONS,
  type PauseReason,
  type RequestId,
  type Revision,
  type Statement,
  type SyncFailure,
  type SyncTime,
  type Transaction,
  type TransactionId,
  type TransactionStatus,
  type UserId,
} from "@moneybackward/domain";
import type {
  CredentialsOwner,
  SealedCredentials,
} from "@moneybackward/usecase";
import {
  accountSk,
  balanceSk,
  connectionSk,
  credentialsSk,
  requestSk,
  statementSk,
  transactionGsi1,
  transactionSk,
  userPk,
} from "./keys";
import {
  amount,
  bytes,
  day,
  expectType,
  type Item,
  instant,
  keyPart,
  list,
  oneOf,
  record,
  text,
} from "./read";

/** Keys every item carries, and the kind of entity it holds. */
type Keyed<Type extends string> = { PK: string; SK: string; type: Type };

const userOf = (item: Item) => keyPart(item, "PK", "USER#") as UserId;

// Connection

type StatusItem =
  | { kind: "healthy" }
  | {
      kind: "awaitingChallenge";
      challenge: {
        id: string;
        kind: Challenge["kind"];
        hint?: string;
        expiresAt: string;
        /** Absent from items saved before images had generations: 0. */
        imageGeneration?: number;
        /** An approval's alone. */
        qrCode?: boolean;
      };
    }
  | { kind: "failing"; reason: FailureReason }
  | { kind: "paused"; reason: PauseReason }
  | { kind: "deleting"; since: string }
  | { kind: "deletionFailed" };

export type ConnectionItem = Keyed<"Connection"> & {
  institution: string;
  name: string;
  status: StatusItem;
  lastSucceededAt?: string;
  syncTime: SyncTime;
  notifiedFailure?: SyncFailure;
};

export function connectionToItem(connection: Connection): ConnectionItem {
  const { status, lastSucceededAt, notifiedFailure } = connection;
  return {
    PK: userPk(connection.userId),
    SK: connectionSk(connection.id),
    type: "Connection",
    institution: connection.institution,
    name: connection.name,
    status:
      status.kind === "awaitingChallenge"
        ? { kind: status.kind, challenge: challengeToItem(status.challenge) }
        : status.kind === "deleting"
          ? { kind: status.kind, since: status.since.toISOString() }
          : status,
    ...(lastSucceededAt && { lastSucceededAt: lastSucceededAt.toISOString() }),
    syncTime: connection.syncTime,
    ...(notifiedFailure && { notifiedFailure }),
  };
}

export function connectionFromItem(item: Item): Connection {
  expectType(item, "Connection");
  return {
    id: keyPart(item, "SK", "CONNECTION#") as ConnectionId,
    userId: userOf(item),
    institution: oneOf(INSTITUTIONS, item.institution, "institution"),
    name: text(item.name, "name"),
    status: statusFromItem(item.status),
    lastSucceededAt:
      item.lastSucceededAt === undefined
        ? undefined
        : instant(item.lastSucceededAt, "lastSucceededAt"),
    syncTime: syncTimeFromItem(item.syncTime),
    notifiedFailure:
      item.notifiedFailure === undefined
        ? undefined
        : oneOf(
            [...PAUSE_REASONS, ...FAILURE_REASONS],
            item.notifiedFailure,
            "notifiedFailure",
          ),
  };
}

function syncTimeFromItem(value: unknown): SyncTime {
  // Saved before Connections had one; automatic derives from the ID, so it loses nothing.
  if (value === undefined) return { kind: "automatic" };
  const syncTime = record(value, "syncTime");
  if (syncTime.kind === "automatic") return { kind: "automatic" };
  if (syncTime.kind !== "chosen") throw new Error("syncTime.kind is unknown");
  const at = record(syncTime.at, "syncTime.at");
  const part = (key: "hour" | "minute", below: number) => {
    const value = at[key];
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < below
    ) {
      return value;
    }
    throw new Error(`syncTime.at.${key} is out of range`);
  };
  return {
    kind: "chosen",
    at: { hour: part("hour", 24), minute: part("minute", 60) },
  };
}

function statusFromItem(value: unknown): ConnectionStatus {
  const status = record(value, "status");
  switch (status.kind) {
    case "healthy":
      return { kind: "healthy" };
    case "awaitingChallenge":
      return {
        kind: "awaitingChallenge",
        challenge: challengeFromItem(status.challenge),
      };
    case "failing":
      return {
        kind: "failing",
        reason: oneOf(FAILURE_REASONS, status.reason, "status.reason"),
      };
    case "paused":
      return {
        kind: "paused",
        reason: oneOf(PAUSE_REASONS, status.reason, "status.reason"),
      };
    case "deleting":
      return { kind: "deleting", since: instant(status.since, "status.since") };
    case "deletionFailed":
      return { kind: "deletionFailed" };
    default:
      throw new Error("status.kind is unknown");
  }
}

function challengeToItem(challenge: Challenge) {
  const { id, kind, hint, expiresAt, imageGeneration } = challenge;
  return {
    id,
    kind,
    ...(hint !== undefined && { hint }),
    expiresAt: expiresAt.toISOString(),
    imageGeneration,
    ...(challenge.kind === "approval" && { qrCode: challenge.qrCode }),
  };
}

function challengeFromItem(value: unknown): Challenge {
  const challenge = record(value, "challenge");
  const common = {
    id: text(challenge.id, "challenge.id") as ChallengeId,
    hint:
      challenge.hint === undefined
        ? undefined
        : text(challenge.hint, "challenge.hint"),
    expiresAt: instant(challenge.expiresAt, "challenge.expiresAt"),
    imageGeneration: generation(challenge.imageGeneration),
  };
  const kind = oneOf(CHALLENGE_KINDS, challenge.kind, "challenge.kind");
  if (kind === "question") {
    return { ...common, kind, hint: text(challenge.hint, "challenge.hint") };
  }
  if (kind !== "approval") return { ...common, kind };
  if (typeof challenge.qrCode !== "boolean") {
    throw new Error("challenge.qrCode is not a boolean");
  }
  return { ...common, kind, qrCode: challenge.qrCode };
}

function generation(value: unknown): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error("challenge.imageGeneration is not a count");
  }
  return value as number;
}

// Credentials

export type CredentialsItem = Keyed<"Credentials"> & SealedCredentials;

export function credentialsToItem(
  owner: CredentialsOwner,
  sealed: SealedCredentials,
): CredentialsItem {
  return {
    PK: userPk(owner.userId),
    SK: credentialsSk(owner.connectionId),
    type: "Credentials",
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    tag: sealed.tag,
    encryptedDataKey: sealed.encryptedDataKey,
  };
}

export function credentialsFromItem(item: Item): SealedCredentials {
  expectType(item, "Credentials");
  return sealedFrom(item);
}

/**
 * The Remembered Device sealed on a Credentials item, under REMEMBERED_DEVICE (docs/adr/0018), or
 * undefined when none is kept.
 */
export function rememberedDeviceFromItem(
  item: Item,
): SealedCredentials | undefined {
  expectType(item, "Credentials");
  const sealed = item[REMEMBERED_DEVICE];
  if (sealed === undefined) return undefined;
  if (typeof sealed !== "object" || sealed === null) {
    throw new Error(`${REMEMBERED_DEVICE} is not a map`);
  }
  return sealedFrom(sealed as Item);
}

/** The attribute of a Credentials item that holds its Connection's Remembered Device. */
export const REMEMBERED_DEVICE = "rememberedDevice";

const sealedFrom = (item: Item): SealedCredentials => ({
  ciphertext: bytes(item.ciphertext, "ciphertext"),
  iv: bytes(item.iv, "iv"),
  tag: bytes(item.tag, "tag"),
  encryptedDataKey: bytes(item.encryptedDataKey, "encryptedDataKey"),
});

// Account

export type AccountItem = Keyed<"Account"> & {
  connectionId: string;
  institutionKeyMac: string;
  kind: Account["kind"];
  name: string;
};

export function accountToItem(userId: UserId, account: Account): AccountItem {
  return {
    PK: userPk(userId),
    SK: accountSk(account.id),
    type: "Account",
    connectionId: account.connectionId,
    institutionKeyMac: account.institutionKeyMac,
    kind: account.kind,
    name: account.name,
  };
}

export function accountFromItem(item: Item): Account {
  expectType(item, "Account");
  return {
    id: keyPart(item, "SK", "ACCOUNT#") as AccountId,
    connectionId: text(item.connectionId, "connectionId") as ConnectionId,
    institutionKeyMac: text(item.institutionKeyMac, "institutionKeyMac"),
    kind: oneOf(ACCOUNT_KINDS, item.kind, "kind"),
    name: text(item.name, "name"),
  };
}

// Balance

export type BalanceItem = Keyed<"Balance"> & { amount: number };

export function balanceToItem(userId: UserId, balance: Balance): BalanceItem {
  return {
    PK: userPk(userId),
    SK: balanceSk(balance.accountId, balance.recordedAt),
    type: "Balance",
    amount: balance.amount,
  };
}

export function balanceFromItem(item: Item): Balance {
  expectType(item, "Balance");
  // The Account ID holds no `#`, and an ISO instant none either.
  const [accountId, recordedAt, ...rest] = keyPart(
    item,
    "SK",
    "BALANCE#",
  ).split("#");
  if (rest.length > 0) throw new Error("SK has too many parts");
  return {
    accountId: text(accountId, "SK account") as AccountId,
    recordedAt: instant(recordedAt, "SK recordedAt"),
    amount: amount(item.amount, "amount"),
  };
}

// Transaction

type TransactionStatusItem =
  | { kind: "pending" }
  | { kind: "posted"; postedOn?: string }
  | { kind: "cancelled" };

type RevisionItem = {
  amount: number;
  usedOn: string;
  description: string;
  recordedAt: string;
};

export type TransactionItem = Keyed<"Transaction"> & {
  GSI1PK: string;
  GSI1SK: string;
  status: TransactionStatusItem;
  revisions: RevisionItem[];
  offset?: OffsetItem;
};

export type OffsetItem = { cardAccountId: string; month: string };

export function transactionToItem(
  userId: UserId,
  transaction: Transaction,
): TransactionItem {
  const { status } = transaction;
  return {
    PK: userPk(userId),
    SK: transactionSk(
      transaction.accountId,
      transaction.revisions[0].usedOn,
      transaction.id,
    ),
    ...transactionGsi1(transaction.id),
    type: "Transaction",
    status:
      status.kind === "posted"
        ? {
            kind: "posted",
            ...(status.postedOn && { postedOn: status.postedOn }),
          }
        : status,
    revisions: transaction.revisions.map((revision) => ({
      ...revision,
      recordedAt: revision.recordedAt.toISOString(),
    })),
    ...(transaction.offset && { offset: { ...transaction.offset } }),
  };
}

export function transactionFromItem(item: Item): Transaction {
  expectType(item, "Transaction");
  const [accountId, , id, ...rest] = keyPart(item, "SK", "TRANSACTION#").split(
    "#",
  );
  if (rest.length > 0) throw new Error("SK has too many parts");
  const revisions = list(item.revisions, "revisions").map(revisionFromItem);
  const [current, ...older] = revisions;
  if (!current) throw new Error("revisions is empty");
  return {
    id: text(id, "SK transaction") as TransactionId,
    accountId: text(accountId, "SK account") as AccountId,
    status: transactionStatusFromItem(item.status),
    revisions: [current, ...older],
    ...(item.offset !== undefined && { offset: offsetFromItem(item.offset) }),
  };
}

function offsetFromItem(value: unknown) {
  const offset = record(value, "offset");
  return {
    cardAccountId: text(
      offset.cardAccountId,
      "offset.cardAccountId",
    ) as AccountId,
    month: billingMonthOf(offset.month, "offset.month"),
  };
}

const billingMonthOf = (value: unknown, what: string) => {
  const month = billingMonth(text(value, what));
  if (!month.ok) throw new Error(`${what} is not a billing month`);
  return month.value;
};

// Statement

export type StatementItem = Keyed<"Statement"> & {
  amount: number;
  debitOn: string;
};

export function statementToItem(
  userId: UserId,
  statement: Statement,
): StatementItem {
  return {
    PK: userPk(userId),
    SK: statementSk(statement.accountId, statement.month),
    type: "Statement",
    amount: statement.amount,
    debitOn: statement.debitOn,
  };
}

export function statementFromItem(item: Item): Statement {
  expectType(item, "Statement");
  const [accountId, month, ...rest] = keyPart(item, "SK", "STATEMENT#").split(
    "#",
  );
  if (rest.length > 0) throw new Error("SK has too many parts");
  return {
    accountId: text(accountId, "SK account") as AccountId,
    month: billingMonthOf(month, "SK month"),
    amount: amount(item.amount, "amount"),
    debitOn: day(item.debitOn, "debitOn"),
  };
}

function revisionFromItem(value: unknown): Revision {
  const revision = record(value, "revision");
  return {
    amount: amount(revision.amount, "revision.amount"),
    usedOn: day(revision.usedOn, "revision.usedOn"),
    description: text(revision.description, "revision.description"),
    recordedAt: instant(revision.recordedAt, "revision.recordedAt"),
  };
}

function transactionStatusFromItem(value: unknown): TransactionStatus {
  const status = record(value, "status");
  switch (status.kind) {
    case "pending":
    case "cancelled":
      return { kind: status.kind };
    case "posted":
      return {
        kind: "posted",
        postedOn:
          status.postedOn === undefined
            ? undefined
            : day(status.postedOn, "status.postedOn"),
      };
    default:
      throw new Error("status.kind is unknown");
  }
}

// Request

/** How long a request is remembered: a resend after that creates again. */
const REQUEST_TTL_S = 24 * 60 * 60;

/**
 * What a request did: added a Connection, or replaced its Credentials. Deleting a Connection
 * deletes the items that name it, found by `id`.
 */
export type Done = {
  kind: "Connection" | "CredentialsReplaced";
  id: ConnectionId;
};

export type RequestItem = Keyed<"Request"> &
  Done & {
    /** Epoch seconds, when DynamoDB's TTL deletes the item. */
    deleteAfter: number;
  };

export function requestToItem(
  userId: UserId,
  requestId: RequestId,
  done: Done,
  now: Date,
): RequestItem {
  return {
    PK: userPk(userId),
    SK: requestSk(requestId),
    type: "Request",
    ...done,
    deleteAfter: Math.floor(now.getTime() / 1000) + REQUEST_TTL_S,
  };
}

export function doneFromItem(item: Item): Done {
  expectType(item, "Request");
  return {
    kind: oneOf(["Connection", "CredentialsReplaced"], item.kind, "kind"),
    id: text(item.id, "id") as ConnectionId,
  };
}
