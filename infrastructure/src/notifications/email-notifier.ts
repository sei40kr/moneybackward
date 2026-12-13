import {
  AdminGetUserCommand,
  type CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { SendEmailCommand, type SESv2Client } from "@aws-sdk/client-sesv2";
import type { Notification } from "@moneybackward/domain";
import type { NotificationSettings, Notifier } from "@moneybackward/usecase";
import { messageOf } from "./message";

/**
 * Emails a Notification to the User's verified address, unless they turned email off
 * (docs/adr/0016). The address is never logged: a failure is rethrown by its error's name alone,
 * since SES puts the address in some messages.
 */
export class EmailNotifier implements Notifier {
  constructor(
    private readonly deps: {
      settings: NotificationSettings;
      cognito: CognitoIdentityProviderClient;
      userPoolId: string;
      ses: SESv2Client;
      /** The address SES sends from, a verified identity. */
      from: string;
      /** The web app's URL, which the email links into. */
      appUrl: string;
    },
  ) {}

  async notify(notification: Notification) {
    const { userId } = notification.connection;
    if (!(await this.deps.settings.emailOn(userId))) return;
    try {
      const to = await this.verifiedAddress(userId);
      if (!to) return;
      const { title, body, path } = messageOf(notification);
      const link = new URL(path, this.deps.appUrl).href;
      await this.deps.ses.send(
        new SendEmailCommand({
          FromEmailAddress: this.deps.from,
          Destination: { ToAddresses: [to] },
          Content: {
            Simple: {
              Subject: {
                // On one line: the Connection's name in it may hold line breaks.
                Data: `[MoneyBackward] ${title.replace(/\s+/g, " ")}`,
                Charset: "UTF-8",
              },
              Body: {
                Text: { Data: `${body}\n\n${link}\n`, Charset: "UTF-8" },
              },
            },
          },
        }),
      );
    } catch (error) {
      throw new Error(
        `The notification email was not sent: ${error instanceof Error ? error.name : "unknown"}`,
      );
    }
  }

  /** A Cognito user ID is the pool's username (CognitoUserSessions). */
  private async verifiedAddress(userId: string): Promise<string | undefined> {
    const { UserAttributes = [] } = await this.deps.cognito.send(
      new AdminGetUserCommand({
        UserPoolId: this.deps.userPoolId,
        Username: userId,
      }),
    );
    const attribute = (name: string) =>
      UserAttributes.find(({ Name }) => Name === name)?.Value;
    return attribute("email_verified") === "true"
      ? attribute("email")
      : undefined;
  }
}
