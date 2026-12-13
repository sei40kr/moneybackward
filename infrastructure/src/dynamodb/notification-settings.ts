import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import type { UserId } from "@moneybackward/domain";
import type { NotificationSettings } from "@moneybackward/usecase";
import { NOTIFICATION_SETTINGS_SK, userPk } from "./keys";

export class DynamoDbNotificationSettings implements NotificationSettings {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async emailOn(userId: UserId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: NOTIFICATION_SETTINGS_SK },
        ConsistentRead: true,
      }),
    );
    // On until the User turns it off.
    return Item?.email !== false;
  }

  async setEmail(userId: UserId, on: boolean) {
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          PK: userPk(userId),
          SK: NOTIFICATION_SETTINGS_SK,
          type: "NotificationSettings",
          email: on,
        },
      }),
    );
  }
}
