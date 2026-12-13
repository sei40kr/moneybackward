import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  paginateQuery,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  Account,
  AccountId,
  Balance,
  ConnectionId,
  DateRange,
  Statement,
  Transaction,
  TransactionId,
  UserId,
} from "@moneybackward/domain";
import type {
  Accounts,
  Balances,
  Offsets,
  OffsetsVersion,
  Statements,
  Transactions,
} from "@moneybackward/usecase";
import {
  accountFromItem,
  accountToItem,
  balanceToItem,
  statementFromItem,
  statementToItem,
  transactionFromItem,
  transactionToItem,
} from "./items";
import { deleteFound } from "./delete";
import {
  accountSk,
  balanceSkPrefix,
  OFFSETS_SK,
  statementSk,
  statementSkPrefix,
  transactionGsi1,
  transactionSk,
  transactionSkBounds,
  transactionSkPrefix,
  userPk,
} from "./keys";

export class DynamoDbAccounts implements Accounts {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async find(userId: UserId, id: AccountId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: accountSk(id) },
      }),
    );
    return Item && accountFromItem(Item);
  }

  async list(userId: UserId) {
    const found: Account[] = [];
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": userPk(userId),
          ":sk": accountSk("" as AccountId),
        },
        // Matching Offsets must see an Account another sync just stored (docs/adr/0014).
        ConsistentRead: true,
      },
    );
    for await (const { Items = [] } of pages) {
      found.push(...Items.map(accountFromItem));
    }
    return found;
  }

  async ofConnection(userId: UserId, connectionId: ConnectionId) {
    const found: Account[] = [];
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        FilterExpression: "connectionId = :connectionId",
        ExpressionAttributeValues: {
          ":pk": userPk(userId),
          ":sk": accountSk("" as AccountId),
          ":connectionId": connectionId,
        },
        // An Account the last sync found must be found again.
        ConsistentRead: true,
      },
    );
    for await (const { Items = [] } of pages) {
      found.push(...Items.map(accountFromItem));
    }
    return found;
  }

  async save(userId: UserId, account: Account) {
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: accountToItem(userId, account),
      }),
    );
  }

  async remove(userId: UserId, id: AccountId) {
    for (const prefix of [
      balanceSkPrefix(id),
      transactionSkPrefix(id),
      statementSkPrefix(id),
    ]) {
      await deleteFound(this.db, {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: { ":pk": userPk(userId), ":sk": prefix },
      });
    }
    await this.db.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: accountSk(id) },
      }),
    );
  }
}

export class DynamoDbBalances implements Balances {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async record(userId: UserId, balance: Balance) {
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: balanceToItem(userId, balance),
      }),
    );
  }
}

export class DynamoDbTransactions implements Transactions {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async inPeriod(userId: UserId, accountId: AccountId, period: DateRange) {
    const { from, to } = transactionSkBounds(accountId, period);
    const found: Transaction[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const page = await this.db.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: "PK = :pk AND SK BETWEEN :from AND :to",
          ExpressionAttributeValues: {
            ":pk": userPk(userId),
            ":from": from,
            ":to": to,
          },
          ConsistentRead: true,
          ExclusiveStartKey,
        }),
      );
      found.push(...(page.Items ?? []).map(transactionFromItem));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    // The key sorts by usage date first; monotonic ULIDs sort in creation order (./ids.ts).
    return found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async oldestPendingOn(userId: UserId, accountId: AccountId) {
    // shortcut: reads the Account's Transactions oldest first up to the first pending one, all of
    // them when none is; a sparse index of pending Transactions once that makes a sync slow.
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const page = await this.db.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
          FilterExpression: "#status.#kind = :pending",
          ExpressionAttributeNames: { "#status": "status", "#kind": "kind" },
          ExpressionAttributeValues: {
            ":pk": userPk(userId),
            ":sk": transactionSkPrefix(accountId),
            ":pending": "pending",
          },
          ConsistentRead: true,
          ExclusiveStartKey,
        }),
      );
      // The key sorts by usage date first.
      const [oldest] = page.Items ?? [];
      if (oldest) return transactionFromItem(oldest).revisions[0].usedOn;
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return undefined;
  }

  async find(userId: UserId, accountId: AccountId, id: TransactionId) {
    const { GSI1PK, GSI1SK } = transactionGsi1(id);
    const { Items = [] } = await this.db.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: "GSI1",
        KeyConditionExpression: "GSI1PK = :pk AND GSI1SK = :sk",
        ExpressionAttributeValues: { ":pk": GSI1PK, ":sk": GSI1SK },
      }),
    );
    // The index spans every User: only the caller's item, of the Account asked for, is an answer.
    const item = Items.find((found) => found.PK === userPk(userId));
    const transaction = item && transactionFromItem(item);
    return transaction?.accountId === accountId ? transaction : undefined;
  }

  async save(
    userId: UserId,
    transactions: readonly Transaction[],
    signal?: AbortSignal,
  ) {
    // A Transaction keeps its usage date (docs/adr/0005), so a put replaces its one item.
    for (const transaction of transactions) {
      signal?.throwIfAborted();
      await this.db.send(
        new PutCommand({
          TableName: this.tableName,
          Item: transactionToItem(userId, transaction),
        }),
      );
    }
  }
}

export class DynamoDbStatements implements Statements {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  private async query(userId: UserId, prefix: string) {
    const found: Statement[] = [];
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: { ":pk": userPk(userId), ":sk": prefix },
        // Matching must see what a sync just stored.
        ConsistentRead: true,
      },
    );
    for await (const { Items = [] } of pages) {
      found.push(...Items.map(statementFromItem));
    }
    return found;
  }

  list(userId: UserId) {
    return this.query(userId, "STATEMENT#");
  }

  ofAccount(userId: UserId, accountId: AccountId) {
    return this.query(userId, statementSkPrefix(accountId));
  }

  async save(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ) {
    for (const statement of statements) {
      signal?.throwIfAborted();
      await this.db.send(
        new PutCommand({
          TableName: this.tableName,
          Item: statementToItem(userId, statement),
        }),
      );
    }
  }

  async remove(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ) {
    for (const statement of statements) {
      signal?.throwIfAborted();
      await this.db.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: {
            PK: userPk(userId),
            SK: statementSk(statement.accountId, statement.month),
          },
        }),
      );
    }
  }
}

/** The most items one TransactWriteItems takes; one of them is the version. */
const TRANSACT_ITEMS_MAX = 100;

export class DynamoDbOffsets implements Offsets {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async version(userId: UserId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: OFFSETS_SK },
        ConsistentRead: true,
      }),
    );
    return Item ? Number(Item.version) : 0;
  }

  async save(
    userId: UserId,
    transactions: readonly Transaction[],
    version: OffsetsVersion,
    signal?: AbortSignal,
  ) {
    const pk = userPk(userId);
    const per = TRANSACT_ITEMS_MAX - 1;
    // At least one part, so a match that changes nothing still moves the version on.
    const parts = Math.max(1, Math.ceil(transactions.length / per));
    for (let part = 0, at = version; part < parts; part++, at++) {
      const i = part * per;
      signal?.throwIfAborted();
      const versionItem = {
        Update: {
          TableName: this.tableName,
          Key: { PK: pk, SK: OFFSETS_SK },
          UpdateExpression: "SET #type = :type, version = :next",
          // Version 0 is the User's before any Offset was saved: no item yet.
          ConditionExpression:
            at === 0 ? "attribute_not_exists(PK)" : "version = :at",
          ExpressionAttributeNames: { "#type": "type" },
          ExpressionAttributeValues: {
            ":type": "Offsets",
            ":next": at + 1,
            ...(at !== 0 && { ":at": at }),
          },
        },
      };
      const offsets = transactions.slice(i, i + per).map((transaction) => ({
        Update: {
          TableName: this.tableName,
          Key: {
            PK: pk,
            SK: transactionSk(
              transaction.accountId,
              transaction.revisions[0].usedOn,
              transaction.id,
            ),
          },
          UpdateExpression: transaction.offset
            ? "SET #offset = :offset"
            : "REMOVE #offset",
          // A Transaction deleted since it was read is not written back as a fragment.
          ConditionExpression: "attribute_exists(PK)",
          ExpressionAttributeNames: { "#offset": "offset" },
          ...(transaction.offset && {
            ExpressionAttributeValues: { ":offset": { ...transaction.offset } },
          }),
        },
      }));
      try {
        await this.db.send(
          new TransactWriteCommand({
            TransactItems: [versionItem, ...offsets],
          }),
        );
      } catch (error) {
        // A condition failed, or another transaction wrote one of the items at once.
        if (error instanceof TransactionCanceledException) return false;
        throw error;
      }
    }
    return true;
  }
}
