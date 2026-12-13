import { setTimeout } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { KMSClient } from "@aws-sdk/client-kms";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { Institution } from "@moneybackward/domain";
import {
  AppSyncConnectionChanges,
  DynamoDbAccounts,
  DynamoDbBalances,
  DynamoDbChallengeAnswers,
  DynamoDbConnections,
  DynamoDbOffsets,
  DynamoDbStatements,
  DynamoDbTransactions,
  KmsCredentialsOpener,
  KmsInstitutionKeyMacs,
  KmsRememberedDevices,
  productionNotifiers,
  newAccountId,
  newChallengeId,
  S3ChallengeImages,
  transactionIdFactory,
} from "@moneybackward/infrastructure";
// Only here: Playwright would break every other Lambda's bundle.
import { probeBrowser, SCRAPERS } from "@moneybackward/infrastructure/scrapers";
import type { Context } from "aws-lambda";
import { handleSync } from "./sync";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const tableName = env("TABLE_NAME");
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const kms = new KMSClient({});
const credentialsKeyId = env("CREDENTIALS_KEY_ID");
const deps = {
  connections: new DynamoDbConnections(db, tableName),
  credentials: new KmsCredentialsOpener(db, tableName, kms, credentialsKeyId),
  devices: new KmsRememberedDevices(db, tableName, kms, credentialsKeyId),
  scraperFor: (institution: Institution) => SCRAPERS[institution](),
  accounts: new DynamoDbAccounts(db, tableName),
  keyMacs: new KmsInstitutionKeyMacs(kms, env("INSTITUTION_KEY_MAC_KEY_ID")),
  balances: new DynamoDbBalances(db, tableName),
  transactions: new DynamoDbTransactions(db, tableName),
  statements: new DynamoDbStatements(db, tableName),
  offsets: new DynamoDbOffsets(db, tableName),
  newAccountId,
  newTransactionId: transactionIdFactory(),
  answers: new DynamoDbChallengeAnswers(db, env("CHALLENGE_ANSWERS_TABLE")),
  images: new S3ChallengeImages(
    new S3Client({}),
    env("CHALLENGE_IMAGES_BUCKET"),
  ),
  changes: new AppSyncConnectionChanges(
    env("SCREEN_API_URL"),
    env("AWS_REGION"),
  ),
  newChallengeId,
  now: () => new Date(),
  pause: (ms: number) => setTimeout(ms),
  notifiers: productionNotifiers({
    db,
    tableName,
    vapidSecretId: env("VAPID_SECRET_ARN"),
    userPoolId: env("USER_POOL_ID"),
    sender: env("NOTIFICATION_SENDER"),
    appUrl: env("APP_URL"),
  }),
};

export const handler = (event: unknown, context: Context) =>
  // The smoke tests' check that the browser starts here: a blank page, no Institution, in any stage.
  (event as { probe?: unknown } | null)?.probe === "browser"
    ? probeBrowser()
    : handleSync(event, context, deps);
