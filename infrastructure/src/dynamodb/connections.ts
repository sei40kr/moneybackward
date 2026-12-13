import { setTimeout } from "node:timers/promises";
import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from "@aws-sdk/client-dynamodb";
import {
  type DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  type Connection,
  type ConnectionId,
  isDeleting,
  type RequestId,
  type UserId,
} from "@moneybackward/domain";
import type {
  Connections,
  SealedCredentials,
  SyncLease,
} from "@moneybackward/usecase";
import {
  connectionFromItem,
  connectionToItem,
  credentialsToItem,
  doneFromItem,
  requestToItem,
} from "./items";
import { type Item, instant, record, text } from "./read";
import { deleteFound } from "./delete";
import { connectionSk, credentialsSk, requestSk, userPk } from "./keys";

const ATTEMPTS = 3;

/** A condition that holds unless the User deleted the Connection. */
const NOT_DELETING = "NOT #status.#kind IN (:deleting, :deletionFailed)";
const NOT_DELETING_VALUES = {
  ":deleting": "deleting",
  ":deletionFailed": "deletionFailed",
};

export class DynamoDbConnections implements Connections {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async find(userId: UserId, id: ConnectionId) {
    return (await this.findWithLease(userId, id))?.connection;
  }

  async findWithLease(userId: UserId, id: ConnectionId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: connectionSk(id) },
        ConsistentRead: true,
      }),
    );
    return Item && withLease(Item);
  }

  async list(userId: UserId) {
    const found: { connection: Connection; lease?: SyncLease }[] = [];
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": userPk(userId),
          ":sk": connectionSk("" as ConnectionId),
        },
        // A Connection just added must show at once.
        ConsistentRead: true,
      },
    );
    for await (const { Items = [] } of pages) {
      found.push(...Items.map(withLease));
    }
    return found;
  }

  async addedBy(userId: UserId, requestId: RequestId) {
    const created = await this.requested(userId, requestId);
    if (created?.kind !== "Connection") return created && "requestTaken";
    return this.find(userId, created.id);
  }

  async add(
    connection: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
  ) {
    const { userId } = connection;
    const owner = { userId, connectionId: connection.id };
    const put = (Item: Record<string, unknown>) => ({
      Put: {
        TableName: this.tableName,
        Item,
        ConditionExpression: "attribute_not_exists(PK)",
      },
    });
    const request = requestToItem(
      userId,
      requestId,
      { kind: "Connection", id: connection.id },
      new Date(),
    );
    /** Saves all three; `stale` names a deleted Connection whose request it may replace. */
    const write = (stale: ConnectionId | undefined) =>
      new TransactWriteCommand({
        TransactItems: [
          put(connectionToItem(connection)),
          put(credentialsToItem(owner, credentials)),
          stale
            ? {
                Put: {
                  TableName: this.tableName,
                  Item: request,
                  ConditionExpression:
                    "attribute_not_exists(PK) OR #id = :stale",
                  ExpressionAttributeNames: { "#id": "id" },
                  ExpressionAttributeValues: { ":stale": stale },
                },
              }
            : put(request),
        ],
      });
    let stale: ConnectionId | undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.db.send(write(stale));
        return connection;
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        const created = await this.requested(userId, requestId);
        // Another kind's request never goes away by waiting, so it is no reason to retry.
        if (created && created.kind !== "Connection") return "requestTaken";
        const id = created?.id;
        const existing = id ? await this.find(userId, id) : undefined;
        if (existing) return existing;
        // A request whose Connection was deleted counts as never sent. No ID is minted twice, so
        // the deleted one never comes back. Without one, a send of the same request still in
        // flight cancelled this one: once it ends, the condition decides.
        stale = id;
        if (attempt === ATTEMPTS) throw error;
        await setTimeout(50 * attempt);
      }
    }
  }

  /** What the request did, whether or not what it named still exists. */
  private async requested(userId: UserId, requestId: RequestId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: requestSk(requestId) },
        ConsistentRead: true,
      }),
    );
    return Item && doneFromItem(Item);
  }

  async replaceCredentials(
    before: Connection,
    after: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
    now: Date,
  ) {
    const { userId, id } = before;
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tableName,
                Key: { PK: userPk(userId), SK: connectionSk(id) },
                UpdateExpression: after.notifiedFailure
                  ? "SET #status = :after, notifiedFailure = :notifiedFailure"
                  : "SET #status = :after REMOVE notifiedFailure",
                // A sync that started, or ended, since `before` was read would sign in with the
                // old Credentials, or its status would be lost.
                ConditionExpression:
                  "attribute_exists(PK) AND #status = :before AND (attribute_not_exists(syncLease) OR syncLease.expiresAt <= :now)",
                ExpressionAttributeNames: { "#status": "status" },
                ExpressionAttributeValues: {
                  ":before": connectionToItem(before).status,
                  ":after": connectionToItem(after).status,
                  ":now": now.toISOString(),
                  ...(after.notifiedFailure && {
                    ":notifiedFailure": after.notifiedFailure,
                  }),
                },
                ReturnValuesOnConditionCheckFailure: "ALL_OLD",
              },
            },
            {
              Put: {
                TableName: this.tableName,
                Item: credentialsToItem(
                  { userId, connectionId: id },
                  credentials,
                ),
              },
            },
            {
              Put: {
                TableName: this.tableName,
                Item: requestToItem(
                  userId,
                  requestId,
                  { kind: "CredentialsReplaced", id },
                  now,
                ),
                ConditionExpression: "attribute_not_exists(PK)",
              },
            },
          ],
        }),
      );
      return "replaced";
    } catch (error) {
      if (!(error instanceof TransactionCanceledException)) throw error;
      const [connection, , request] = error.CancellationReasons ?? [];
      if (await this.deleting(userId, id)) return "deleting";
      if (request?.Code === "ConditionalCheckFailed") {
        const done = await this.requested(userId, requestId);
        return done?.kind === "CredentialsReplaced" && done.id === id
          ? "repeated"
          : "requestTaken";
      }
      if (connection?.Code !== "ConditionalCheckFailed") throw error;
      return connection.Item ? "busy" : "gone";
    }
  }

  async saveSettings(connection: Connection) {
    const { name, syncTime } = connectionToItem(connection);
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: {
            PK: userPk(connection.userId),
            SK: connectionSk(connection.id),
          },
          UpdateExpression: "SET #name = :name, syncTime = :syncTime",
          ConditionExpression: `attribute_exists(PK) AND ${NOT_DELETING}`,
          ExpressionAttributeNames: {
            "#name": "name",
            "#status": "status",
            "#kind": "kind",
          },
          ExpressionAttributeValues: {
            ":name": name,
            ":syncTime": syncTime,
            ...NOT_DELETING_VALUES,
          },
        }),
      );
      return "saved";
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return (await this.deleting(connection.userId, connection.id))
        ? "deleting"
        : "gone";
    }
  }

  async startDeletion(userId: UserId, id: ConnectionId, now: Date) {
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { PK: userPk(userId), SK: connectionSk(id) },
          // A sync that let its lease expire can no longer save what it read.
          UpdateExpression: "SET #status = :deleting REMOVE syncLease",
          ConditionExpression:
            "attribute_exists(PK) AND (attribute_not_exists(syncLease) OR syncLease.expiresAt <= :now)",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":deleting": { kind: "deleting", since: now.toISOString() },
            ":now": now.toISOString(),
          },
          ReturnValuesOnConditionCheckFailure: "ALL_OLD",
        }),
      );
      return "started";
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return error.Item ? "busy" : "gone";
    }
  }

  async failDeletion(userId: UserId, id: ConnectionId) {
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { PK: userPk(userId), SK: connectionSk(id) },
          UpdateExpression: "SET #status = :failed",
          ConditionExpression: "#status.#kind = :deleting",
          ExpressionAttributeNames: { "#status": "status", "#kind": "kind" },
          ExpressionAttributeValues: {
            ":failed": { kind: "deletionFailed" },
            ":deleting": "deleting",
          },
        }),
      );
    } catch (error) {
      // Gone, or deleting no longer: nothing failed.
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  /** Whether the Connection is there, and the User deleted it. */
  private async deleting(userId: UserId, id: ConnectionId) {
    const found = await this.find(userId, id);
    return found !== undefined && isDeleting(found);
  }

  async delete(userId: UserId, id: ConnectionId) {
    const key = (SK: string) => ({
      Delete: { TableName: this.tableName, Key: { PK: userPk(userId), SK } },
    });
    await this.db.send(
      new TransactWriteCommand({
        TransactItems: [key(credentialsSk(id)), key(connectionSk(id))],
      }),
    );
    // A request whose Connection is gone counts as never sent, so these may go last.
    await deleteFound(this.db, {
      TableName: this.tableName,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      FilterExpression: "#id = :id",
      ExpressionAttributeNames: { "#id": "id" },
      ExpressionAttributeValues: {
        ":pk": userPk(userId),
        ":sk": requestSk("" as RequestId),
        ":id": id,
      },
    });
  }

  async startSync(
    userId: UserId,
    id: ConnectionId,
    lease: SyncLease,
    now: Date,
  ) {
    try {
      const { Attributes } = await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { PK: userPk(userId), SK: connectionSk(id) },
          UpdateExpression: "SET syncLease = :lease",
          // ISO instants in UTC compare as text in time order.
          ConditionExpression: `attribute_exists(PK) AND ${NOT_DELETING} AND (attribute_not_exists(syncLease) OR syncLease.expiresAt <= :now)`,
          ExpressionAttributeNames: { "#status": "status", "#kind": "kind" },
          ExpressionAttributeValues: {
            ":lease": {
              token: lease.token,
              expiresAt: lease.expiresAt.toISOString(),
            },
            ":now": now.toISOString(),
            ...NOT_DELETING_VALUES,
          },
          ReturnValues: "ALL_NEW",
        }),
      );
      return Attributes && connectionFromItem(Attributes);
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      // A Connection there and not deleting failed on the lease another sync holds.
      const found = await this.find(userId, id);
      return found && !isDeleting(found) ? "busy" : undefined;
    }
  }

  async saveSyncStatus(connection: Connection, token: string) {
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: {
            PK: userPk(connection.userId),
            SK: connectionSk(connection.id),
          },
          UpdateExpression: "SET #status = :status",
          ConditionExpression:
            "attribute_exists(PK) AND syncLease.#token = :token",
          ExpressionAttributeNames: { "#status": "status", "#token": "token" },
          ExpressionAttributeValues: {
            ":status": connectionToItem(connection).status,
            ":token": token,
          },
        }),
      );
      return true;
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return false;
    }
  }

  async endSync(connection: Connection, token: string) {
    const { status, lastSucceededAt, notifiedFailure } =
      connectionToItem(connection);
    // Each attribute without a value is removed, as is the lease.
    const set = [
      "#status = :status",
      lastSucceededAt && "lastSucceededAt = :at",
      notifiedFailure && "notifiedFailure = :notifiedFailure",
    ].filter(Boolean);
    const remove = [
      "syncLease",
      !lastSucceededAt && "lastSucceededAt",
      !notifiedFailure && "notifiedFailure",
    ].filter(Boolean);
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: {
            PK: userPk(connection.userId),
            SK: connectionSk(connection.id),
          },
          UpdateExpression: `SET ${set.join(", ")} REMOVE ${remove.join(", ")}`,
          ConditionExpression:
            "attribute_exists(PK) AND syncLease.#token = :token",
          ExpressionAttributeNames: { "#status": "status", "#token": "token" },
          ExpressionAttributeValues: {
            ":status": status,
            ":token": token,
            ...(lastSucceededAt && { ":at": lastSucceededAt }),
            ...(notifiedFailure && { ":notifiedFailure": notifiedFailure }),
          },
        }),
      );
      return true;
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return false;
    }
  }
}

function withLease(item: Item): {
  connection: Connection;
  lease?: SyncLease;
} {
  const connection = connectionFromItem(item);
  if (item.syncLease === undefined) return { connection };
  const lease = record(item.syncLease, "syncLease");
  return {
    connection,
    lease: {
      token: text(lease.token, "syncLease.token"),
      expiresAt: instant(lease.expiresAt, "syncLease.expiresAt"),
    },
  };
}
