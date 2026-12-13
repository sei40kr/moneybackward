import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  CognitoUserSessions,
  DynamoDbPasswordChanges,
} from "@moneybackward/infrastructure";
import type {
  CustomMessageTriggerHandler,
  PostConfirmationTriggerHandler,
} from "aws-lambda";
import { handleCustomMessage } from "./custom-message";
import { handlePostConfirmation } from "./post-confirmation";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const appUrl = env("APP_URL");
const tableName = env("TABLE_NAME");

const cognito = new CognitoIdentityProviderClient({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const deps = {
  passwords: new DynamoDbPasswordChanges(db, tableName),
  now: () => new Date(),
};

export const customMessage: CustomMessageTriggerHandler = async (event) =>
  handleCustomMessage(event, appUrl);

export const postConfirmation: PostConfirmationTriggerHandler = async (event) =>
  handlePostConfirmation(event, {
    ...deps,
    // The function's own policy allows signing out on this stage's pool and no other.
    cognito: new CognitoUserSessions(cognito, event.userPoolId),
  });
