import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  PutCommand,
  paginateQuery,
} from "@aws-sdk/lib-dynamodb";
import {
  PUSH_SUBSCRIPTIONS_PER_USER,
  type PushSubscription,
  type UserId,
} from "@moneybackward/domain";
import type { PushSubscriptions } from "@moneybackward/usecase";
import { monotonicFactory } from "ulid";
import { pushSubscriptionSk, userPk } from "./keys";
import { type Item, text } from "./read";

const fromItem = (item: Item): PushSubscription => ({
  endpoint: text(item.endpoint, "endpoint"),
  keys: {
    p256dh: text(item.p256dh, "p256dh"),
    auth: text(item.auth, "auth"),
  },
});

/** Sorts in the order subscriptions were added, those added in one millisecond included. */
const newId = monotonicFactory();

/** Each device's Web Push, in the User's partition (docs/adr/0016). */
export class DynamoDbPushSubscriptions implements PushSubscriptions {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  /** The User's subscriptions as items, each with its key. */
  private async items(userId: UserId): Promise<Item[]> {
    const found: Item[] = [];
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": userPk(userId),
          ":sk": pushSubscriptionSk(""),
        },
        // A device just subscribed must not be added twice.
        ConsistentRead: true,
      },
    );
    for await (const { Items = [] } of pages) found.push(...Items);
    return found;
  }

  // shortcut: two adds of one endpoint at the same instant can both put an item, so the device
  // gets each notification twice until one is removed; upgrade to a guard item if that shows up.
  async add(userId: UserId, subscription: PushSubscription) {
    const held = await this.items(userId);
    if (held.some((item) => item.endpoint === subscription.endpoint)) return;
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          PK: userPk(userId),
          SK: pushSubscriptionSk(newId()),
          type: "PushSubscription",
          endpoint: subscription.endpoint,
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
      }),
    );
    // In SK order, so by ULID, oldest first.
    const kept = await this.items(userId);
    for (const item of kept.slice(0, -PUSH_SUBSCRIPTIONS_PER_USER)) {
      await this.db.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { PK: item.PK, SK: item.SK },
        }),
      );
    }
  }

  async remove(userId: UserId, endpoint: string) {
    for (const item of await this.items(userId)) {
      if (item.endpoint !== endpoint) continue;
      await this.db.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { PK: item.PK, SK: item.SK },
        }),
      );
    }
  }

  async ofUser(userId: UserId) {
    return (await this.items(userId)).map(fromItem);
  }
}
