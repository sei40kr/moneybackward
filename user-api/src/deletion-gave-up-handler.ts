import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  DynamoDbConnections,
  productionNotifiers,
} from "@moneybackward/infrastructure";
import type { Handler } from "aws-lambda";
import { handleDeletionGaveUp } from "./connection-deletion";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const tableName = env("TABLE_NAME");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const deps = {
  connections: new DynamoDbConnections(db, tableName),
  notifiers: productionNotifiers({
    db,
    tableName,
    vapidSecretId: env("VAPID_SECRET_ARN"),
    userPoolId: env("USER_POOL_ID"),
    sender: env("NOTIFICATION_SENDER"),
    appUrl: env("APP_URL"),
  }),
};

export const deletionGaveUp: Handler<
  Parameters<typeof handleDeletionGaveUp>[0]
> = (event) => handleDeletionGaveUp(event, deps);
