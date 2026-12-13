import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { Notifier } from "@moneybackward/usecase";
import { sendNotification } from "web-push";
import { DynamoDbNotificationSettings } from "../dynamodb/notification-settings";
import { DynamoDbPushSubscriptions } from "../dynamodb/push-subscriptions";
import { EmailNotifier } from "./email-notifier";
import { vapidKeysFrom } from "./vapid-keys";
import { WebPushNotifier } from "./web-push-notifier";

/**
 * Each request's limits, so one that hangs fails well within notifyAll's: the email notifier makes
 * two in a row.
 */
const requestHandler = { connectionTimeout: 2_000, requestTimeout: 5_000 };

/** Web Push and email, as every function that notifies the User sends them (docs/adr/0016). */
export function productionNotifiers(config: {
  db: DynamoDBDocumentClient;
  tableName: string;
  vapidSecretId: string;
  userPoolId: string;
  sender: string;
  appUrl: string;
}): Notifier[] {
  const { db, tableName, appUrl } = config;
  return [
    new WebPushNotifier({
      subscriptions: new DynamoDbPushSubscriptions(db, tableName),
      vapidKeys: vapidKeysFrom(
        new SecretsManagerClient({ requestHandler }),
        config.vapidSecretId,
      ),
      subject: appUrl,
      send: sendNotification,
      now: () => new Date(),
    }),
    new EmailNotifier({
      settings: new DynamoDbNotificationSettings(db, tableName),
      cognito: new CognitoIdentityProviderClient({ requestHandler }),
      userPoolId: config.userPoolId,
      ses: new SESv2Client({ requestHandler }),
      from: config.sender,
      appUrl,
    }),
  ];
}
