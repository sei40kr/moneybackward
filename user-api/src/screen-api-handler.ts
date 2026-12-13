import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { KMSClient } from "@aws-sdk/client-kms";
import { LambdaClient } from "@aws-sdk/client-lambda";
import { S3Client } from "@aws-sdk/client-s3";
import { SchedulerClient } from "@aws-sdk/client-scheduler";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { INSTITUTIONS } from "@moneybackward/domain";
import {
  DynamoDbAccounts,
  CognitoUserSessions,
  DynamoDbChallengeAnswers,
  DynamoDbConnections,
  DynamoDbTransactions,
  DynamoDbNotificationSettings,
  DynamoDbPasswordChanges,
  DynamoDbPushSubscriptions,
  KmsCredentialsSealer,
  LambdaDeletionStarter,
  LambdaSyncStarter,
  newConnectionId,
  S3ChallengeImages,
  SchedulerSyncSchedules,
} from "@moneybackward/infrastructure";
import type { AppSyncResolverHandler } from "aws-lambda";
import { resolveScreenApi } from "./screen-api";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const tableName = env("TABLE_NAME");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const lambda = new LambdaClient({});
const deps = {
  connections: new DynamoDbConnections(db, tableName),
  sealer: new KmsCredentialsSealer(
    new KMSClient({}),
    env("CREDENTIALS_KEY_ID"),
  ),
  syncs: new LambdaSyncStarter(lambda, env("SYNC_FUNCTION_ARN")),
  deletions: new LambdaDeletionStarter(lambda, env("DELETION_FUNCTION_ARN")),
  schedules: new SchedulerSyncSchedules(new SchedulerClient({}), {
    groupName: env("SYNC_SCHEDULE_GROUP"),
    syncFunctionArn: env("SYNC_FUNCTION_ARN"),
    roleArn: env("SYNC_SCHEDULER_ROLE_ARN"),
  }),
  // The demo Institution signs in nowhere; only a deploy that sets OFFER_DEMO offers it.
  offered: new Set(
    INSTITUTIONS.filter(
      (id) => id !== "demo" || process.env.OFFER_DEMO === "true",
    ),
  ),
  // Gives answers and never reads them: the role may only put to the table.
  answers: new DynamoDbChallengeAnswers(db, env("CHALLENGE_ANSWERS_TABLE")),
  images: new S3ChallengeImages(
    new S3Client({}),
    env("CHALLENGE_IMAGES_BUCKET"),
  ),
  newConnectionId,
  accounts: new DynamoDbAccounts(db, tableName),
  transactions: new DynamoDbTransactions(db, tableName),
  sessions: new CognitoUserSessions(
    new CognitoIdentityProviderClient({}),
    env("USER_POOL_ID"),
  ),
  passwords: new DynamoDbPasswordChanges(db, tableName),
  now: () => new Date(),
  pushSubscriptions: new DynamoDbPushSubscriptions(db, tableName),
  notificationSettings: new DynamoDbNotificationSettings(db, tableName),
  pushPublicKey: env("VAPID_PUBLIC_KEY"),
};

export const screenApi: AppSyncResolverHandler<
  Record<string, unknown>,
  unknown
> = (event) => resolveScreenApi(event, deps);
