import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SchedulerClient } from "@aws-sdk/client-scheduler";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  DynamoDbAccounts,
  DynamoDbChallengeAnswers,
  DynamoDbConnections,
  DynamoDbOffsets,
  DynamoDbStatements,
  DynamoDbTransactions,
  S3ChallengeImages,
  SchedulerSyncSchedules,
} from "@moneybackward/infrastructure";
import type { Handler } from "aws-lambda";
import { handleConnectionDeletion } from "./connection-deletion";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const tableName = env("TABLE_NAME");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const deps = {
  connections: new DynamoDbConnections(db, tableName),
  // It only deletes schedules; the role may create none.
  schedules: new SchedulerSyncSchedules(new SchedulerClient({}), {
    groupName: env("SYNC_SCHEDULE_GROUP"),
    syncFunctionArn: env("SYNC_FUNCTION_ARN"),
    roleArn: env("SYNC_SCHEDULER_ROLE_ARN"),
  }),
  // Finds answers by their keys alone and deletes them, never reading one (docs/adr/0007).
  answers: new DynamoDbChallengeAnswers(db, env("CHALLENGE_ANSWERS_TABLE")),
  images: new S3ChallengeImages(
    new S3Client({}),
    env("CHALLENGE_IMAGES_BUCKET"),
  ),
  accounts: new DynamoDbAccounts(db, tableName),
  statements: new DynamoDbStatements(db, tableName),
  transactions: new DynamoDbTransactions(db, tableName),
  offsets: new DynamoDbOffsets(db, tableName),
};

export const connectionDeletion: Handler<
  Parameters<typeof handleConnectionDeletion>[0]
> = (event) => handleConnectionDeletion(event, deps);
