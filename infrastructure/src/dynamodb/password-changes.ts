import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import type { UserId } from "@moneybackward/domain";
import type { PasswordChanges } from "@moneybackward/usecase";
import { PASSWORD_SK, userPk } from "./keys";
import { instant } from "./read";

export class DynamoDbPasswordChanges implements PasswordChanges {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async lastChangedAt(userId: UserId) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { PK: userPk(userId), SK: PASSWORD_SK },
      }),
    );
    return Item && instant(Item.changedAt, "changedAt");
  }

  async record(userId: UserId, at: Date) {
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          PK: userPk(userId),
          SK: PASSWORD_SK,
          type: "PasswordChange",
          changedAt: at.toISOString(),
        },
      }),
    );
  }
}
