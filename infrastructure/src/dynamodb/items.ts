import {
  type Account,
  ACCOUNT_KINDS,
  type AccountId,
  type Balance,
  type Challenge,
  type ChallengeImageId,
  type Client,
  CLIENT_KINDS,
  type ClientId,
  type Connection,
  type ConnectionId,
  type ConnectionStatus,
  FAILURE_REASONS,
  type FailureReason,
  type Grant,
  type GrantedAccounts,
  type Institution,
  PAUSE_REASONS,
  type PauseReason,
  type Revision,
  type Scope,
  SCOPES,
  type Transaction,
  type TransactionId,
  type TransactionStatus,
  type UserId,
} from "@moneybackward/domain";
import {
  accountSk,
  balanceSk,
  clientGsi1,
  clientSk,
  connectionSk,
  grantSk,
  transactionSk,
  userPk,
} from "./keys";
import {
  amount,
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
        prompt:
          { kind: "oneTimePassword" } | { kind: "captcha"; image: string };
        expiresAt: string;
      };
    }
  | { kind: "failing"; reason: FailureReason }
  | { kind: "paused"; reason: PauseReason };

export type ConnectionItem = Keyed<"Connection"> & {
  institution: string;
  name: string;
  status: StatusItem;
  lastSucceededAt?: string;
};

export function connectionToItem(connection: Connection): ConnectionItem {
  const { status, lastSucceededAt } = connection;
  return {
    PK: userPk(connection.userId),
    SK: connectionSk(connection.id),
    type: "Connection",
    institution: connection.institution,
    name: connection.name,
    status:
      status.kind === "awaitingChallenge"
        ? {
            kind: status.kind,
            challenge: {
              prompt: status.challenge.prompt,
              expiresAt: status.challenge.expiresAt.toISOString(),
            },
          }
        : status,
    ...(lastSucceededAt && { lastSucceededAt: lastSucceededAt.toISOString() }),
  };
}

export function connectionFromItem(item: Item): Connection {
  expectType(item, "Connection");
  return {
    id: keyPart(item, "SK", "CONNECTION#") as ConnectionId,
    userId: userOf(item),
    // shortcut: INSTITUTIONS is empty until the first Scraper lands; check membership then.
    institution: text(item.institution, "institution") as Institution,
    name: text(item.name, "name"),
    status: statusFromItem(item.status),
    lastSucceededAt:
      item.lastSucceededAt === undefined
        ? undefined
        : instant(item.lastSucceededAt, "lastSucceededAt"),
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
    default:
      throw new Error("status.kind is unknown");
  }
}

function challengeFromItem(value: unknown): Challenge {
  const challenge = record(value, "challenge");
  const prompt = record(challenge.prompt, "challenge.prompt");
  const expiresAt = instant(challenge.expiresAt, "challenge.expiresAt");
  if (prompt.kind === "oneTimePassword") {
    return { prompt: { kind: "oneTimePassword" }, expiresAt };
  }
  if (prompt.kind === "captcha") {
    const image = text(prompt.image, "challenge.prompt.image");
    return {
      prompt: { kind: "captcha", image: image as ChallengeImageId },
      expiresAt,
    };
  }
  throw new Error("challenge.prompt.kind is unknown");
}

// Account

export type AccountItem = Keyed<"Account"> & {
  connectionId: string;
  kind: Account["kind"];
  name: string;
};

export function accountToItem(userId: UserId, account: Account): AccountItem {
  return {
    PK: userPk(userId),
    SK: accountSk(account.id),
    type: "Account",
    connectionId: account.connectionId,
    kind: account.kind,
    name: account.name,
  };
}

export function accountFromItem(item: Item): Account {
  expectType(item, "Account");
  return {
    id: keyPart(item, "SK", "ACCOUNT#") as AccountId,
    connectionId: text(item.connectionId, "connectionId") as ConnectionId,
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
  status: TransactionStatusItem;
  revisions: RevisionItem[];
};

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

// Client

export type ClientItem = Keyed<"Client"> & {
  GSI1PK: string;
  GSI1SK: string;
  name: string;
  kind: Client["kind"];
  redirectUris: string[];
};

export function clientToItem(client: Client): ClientItem {
  return {
    PK: userPk(client.userId),
    SK: clientSk(client.id),
    ...clientGsi1(client.id),
    type: "Client",
    name: client.name,
    kind: client.kind,
    redirectUris: [...client.redirectUris],
  };
}

export function clientFromItem(item: Item): Client {
  expectType(item, "Client");
  return {
    id: keyPart(item, "SK", "CLIENT#") as ClientId,
    userId: userOf(item),
    name: text(item.name, "name"),
    kind: oneOf(CLIENT_KINDS, item.kind, "kind"),
    redirectUris: list(item.redirectUris, "redirectUris").map((uri) =>
      text(uri, "redirectUris[]"),
    ),
  };
}

// Grant

export type GrantItem = Keyed<"Grant"> & {
  scopes: Scope[];
  accounts: { kind: "all" } | { kind: "chosen"; ids: string[] };
};

export function grantToItem(grant: Grant): GrantItem {
  const { accounts } = grant;
  return {
    PK: userPk(grant.userId),
    SK: grantSk(grant.clientId),
    type: "Grant",
    scopes: [...grant.scopes],
    accounts:
      accounts.kind === "all"
        ? { kind: "all" }
        : { kind: "chosen", ids: [...accounts.ids] },
  };
}

export function grantFromItem(item: Item): Grant {
  expectType(item, "Grant");
  return {
    userId: userOf(item),
    clientId: keyPart(item, "SK", "GRANT#") as ClientId,
    scopes: new Set(
      list(item.scopes, "scopes").map((scope) =>
        oneOf(SCOPES, scope, "scopes[]"),
      ),
    ),
    accounts: grantedAccountsFromItem(item.accounts),
  };
}

function grantedAccountsFromItem(value: unknown): GrantedAccounts {
  const accounts = record(value, "accounts");
  if (accounts.kind === "all") return { kind: "all" };
  if (accounts.kind === "chosen") {
    return {
      kind: "chosen",
      ids: new Set(
        list(accounts.ids, "accounts.ids").map(
          (id) => text(id, "accounts.ids[]") as AccountId,
        ),
      ),
    };
  }
  throw new Error("accounts.kind is unknown");
}
