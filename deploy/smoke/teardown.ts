import {
  AdminGetUserCommand,
  AdminUserGlobalSignOutCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  DeleteItemCommand,
  DynamoDBClient,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { SMOKE_OTHER_USER_EMAIL, SMOKE_USER_EMAIL } from "../lib/auth";
import { REGION } from "../lib/region";
import { cognito, devOutputs } from "./stack";

/**
 * Runs once after every smoke file: ends the smoke Users' Sessions, which each sign-in starts, and
 * forgets when their password last changed, their Offsets' version, their notification settings and
 * any Push Subscription a failed test left, so a run leaves nothing on dev.
 */
export async function teardown() {
  const out = await devOutputs();
  const db = new DynamoDBClient({ region: REGION });
  for (const email of [SMOKE_USER_EMAIL, SMOKE_OTHER_USER_EMAIL]) {
    const { UserAttributes } = await cognito.send(
      new AdminGetUserCommand({ UserPoolId: out.UserPoolId, Username: email }),
    );
    const sub = UserAttributes?.find((a) => a.Name === "sub")?.Value;
    await cognito.send(
      new AdminUserGlobalSignOutCommand({
        UserPoolId: out.UserPoolId,
        Username: email,
      }),
    );
    const { Items: subscriptions = [] } = await db.send(
      new QueryCommand({
        TableName: out.TableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": { S: `USER#${sub}` },
          ":sk": { S: "PUSH_SUBSCRIPTION#" },
        },
      }),
    );
    // Every sync leaves the version of the User's Offsets (docs/adr/0014).
    for (const sk of [
      "PASSWORD",
      "OFFSETS",
      "NOTIFICATION_SETTINGS",
      ...subscriptions.map((item) => item.SK?.S as string),
    ]) {
      await db.send(
        new DeleteItemCommand({
          TableName: out.TableName,
          Key: { PK: { S: `USER#${sub}` }, SK: { S: sk } },
        }),
      );
    }
  }
}
