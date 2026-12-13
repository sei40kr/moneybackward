import type {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import type {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";
import type { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import type {
  ChallengeId,
  ConnectionId,
  Notification,
  UserId,
} from "@moneybackward/domain";
import {
  MemoryNotificationSettings,
  MemoryPushSubscriptions,
} from "@moneybackward/usecase/memory";
import { describe, expect, it } from "vitest";
import { EmailNotifier } from "./email-notifier";
import { messageOf } from "./message";
import { vapidKeysFrom } from "./vapid-keys";
import { type SendPush, WebPushNotifier } from "./web-push-notifier";

const userId = "u1" as UserId;
const connection = {
  id: "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB" as ConnectionId,
  userId,
  name: "給与口座",
  institution: "demo" as const,
};
const challenge: Notification = {
  connection,
  about: {
    kind: "challenge",
    challenge: {
      id: "ch1" as ChallengeId,
      imageGeneration: 0,
      kind: "oneTimePassword",
      hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
      expiresAt: new Date("2026-12-10T21:10:00Z"),
    },
  },
};
const failed: Notification = {
  connection,
  about: { kind: "syncFailed", reason: "credentialsRejected" },
};
const deletionFailed: Notification = {
  connection,
  about: { kind: "deletionFailed" },
};

describe("messageOf", () => {
  it("asks for a Challenge's answer by its deadline on Japan time, on the Challenge's page", () => {
    expect(messageOf(challenge)).toEqual({
      title: "ワンタイムパスワードの入力が必要です",
      body: "給与口座(デモ銀行)の取得を続けるには、06:10までにワンタイムパスワードを入力してください。",
      path: "/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/challenge/",
    });
  });

  it("asks for an approval in the Institution's app, then on the Challenge's page", () => {
    const approval: Notification = {
      connection,
      about: {
        kind: "challenge",
        challenge: {
          id: "ch1" as ChallengeId,
          imageGeneration: 0,
          kind: "approval",
          qrCode: true,
          hint: undefined,
          expiresAt: new Date("2026-12-10T21:10:00Z"),
        },
      },
    };
    expect(messageOf(approval)).toEqual({
      title: "ログインの承認が必要です",
      body: "給与口座(デモ銀行)の取得を続けるには、06:10までに金融機関のアプリでログインを承認し、このサービスで「承認しました」を押してください。",
      path: "/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/challenge/",
    });
  });

  it("says the Institution asks a question, not that a code was sent", () => {
    const question: Notification = {
      connection,
      about: {
        kind: "challenge",
        challenge: {
          id: "ch1" as ChallengeId,
          imageGeneration: 0,
          kind: "question",
          hint: "カード裏面のセキュリティコード（3桁）を入力してください。",
          expiresAt: new Date("2026-12-10T21:10:00Z"),
        },
      },
    };
    expect(messageOf(question)).toEqual({
      title: "金融機関からの質問への回答が必要です",
      body: "給与口座(デモ銀行)の取得を続けるには、06:10までに金融機関からの質問に回答してください。",
      path: "/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/challenge/",
    });
  });

  it("says why a sync failed, on the Connection's page", () => {
    expect(messageOf(failed)).toMatchObject({
      title: "給与口座の取得に失敗しました",
      path: "/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/",
    });
    expect(messageOf(failed).body).toContain("ログイン情報が正しくない");
  });

  it("asks the User to delete again", () => {
    expect(messageOf(deletionFailed)).toMatchObject({
      title: "給与口座の削除に失敗しました",
      path: "/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/",
    });
  });
});

const keys = { p256dh: "p".repeat(87), auth: "a".repeat(22) };
const phone = { endpoint: "https://web.push.apple.com/phone", keys };
const laptop = { endpoint: "https://fcm.googleapis.com/fcm/send/l", keys };
const vapid = { publicKey: "public", privateKey: "private" };

function webPush(answer: (endpoint: string) => Promise<unknown>) {
  const subscriptions = new MemoryPushSubscriptions();
  const sent: Parameters<SendPush>[] = [];
  const notifier = new WebPushNotifier({
    subscriptions,
    vapidKeys: async () => vapid,
    subject: "https://app.example",
    send: async (...args) => {
      sent.push(args);
      return answer(args[0].endpoint);
    },
    // 8 minutes before the Challenge expires.
    now: () => new Date("2026-12-10T21:02:00Z"),
  });
  return { subscriptions, sent, notifier };
}

const pushError = (statusCode: number) =>
  Object.assign(new Error("Received unexpected response code"), {
    statusCode,
    endpoint: phone.endpoint,
  });

describe("WebPushNotifier", () => {
  it("sends the message to each of the User's devices, signed with VAPID", async () => {
    const { subscriptions, sent, notifier } = webPush(async () => ({}));
    await subscriptions.add(userId, phone);
    await subscriptions.add(userId, laptop);
    await subscriptions.add("u2" as UserId, {
      ...phone,
      endpoint: `${phone.endpoint}2`,
    });
    await notifier.notify(failed);
    expect(sent.map(([subscription]) => subscription)).toEqual([phone, laptop]);
    const [, payload, options] = sent[0] ?? [];
    expect(JSON.parse(String(payload))).toEqual(messageOf(failed));
    expect(options).toEqual({
      vapidDetails: { subject: "https://app.example", ...vapid },
      TTL: 86_400,
      urgency: "normal",
      timeout: 10_000,
    });
  });

  it("keeps a Challenge no longer than it can be answered, and sends it first", async () => {
    const { subscriptions, sent, notifier } = webPush(async () => ({}));
    await subscriptions.add(userId, phone);
    await notifier.notify(challenge);
    expect(sent[0]?.[2]).toMatchObject({ TTL: 480, urgency: "high" });
  });

  it("forgets a device its push service says is gone, and tells the others", async () => {
    const { subscriptions, sent, notifier } = webPush(async (endpoint) => {
      if (endpoint === phone.endpoint) throw pushError(410);
    });
    await subscriptions.add(userId, phone);
    await subscriptions.add(userId, laptop);
    await notifier.notify(failed);
    expect(sent).toHaveLength(2);
    expect(await subscriptions.ofUser(userId)).toEqual([laptop]);
  });

  it("keeps a device that failed otherwise, and fails without naming its endpoint", async () => {
    const { subscriptions, notifier } = webPush(async () => {
      throw pushError(500);
    });
    await subscriptions.add(userId, phone);
    const notified = notifier.notify(failed);
    await expect(notified).rejects.toThrow(
      "Web Push failed for 1 device(s): 500",
    );
    await expect(notified).rejects.not.toThrow(phone.endpoint);
    expect(await subscriptions.ofUser(userId)).toEqual([phone]);
  });

  it("reads no key for a User with no device", async () => {
    let read = 0;
    const notifier = new WebPushNotifier({
      subscriptions: new MemoryPushSubscriptions(),
      vapidKeys: async () => {
        read++;
        return vapid;
      },
      subject: "https://app.example",
      send: async () => ({}),
      now: () => new Date(),
    });
    await notifier.notify(failed);
    expect(read).toBe(0);
  });
});

describe("vapidKeysFrom", () => {
  it("reads the secret once, and again only after a failed read", async () => {
    const answers = [
      async () => {
        throw new Error("throttled");
      },
      async () => ({ SecretString: JSON.stringify(vapid) }),
    ];
    const asked: GetSecretValueCommand["input"][] = [];
    const client = {
      send: async (command: GetSecretValueCommand) => {
        asked.push(command.input);
        return (answers.shift() ?? answers[0])?.();
      },
    } as unknown as SecretsManagerClient;
    const keys = vapidKeysFrom(client, "vapid");
    await expect(keys()).rejects.toThrow("throttled");
    expect(await keys()).toEqual(vapid);
    expect(await keys()).toEqual(vapid);
    expect(asked).toEqual([{ SecretId: "vapid" }, { SecretId: "vapid" }]);
  });
});

function email(attributes: Record<string, string>) {
  const settings = new MemoryNotificationSettings();
  const looked: AdminGetUserCommand["input"][] = [];
  const sent: SendEmailCommand["input"][] = [];
  const cognito = {
    send: async (command: AdminGetUserCommand) => {
      looked.push(command.input);
      return {
        UserAttributes: Object.entries(attributes).map(([Name, Value]) => ({
          Name,
          Value,
        })),
      };
    },
  } as unknown as CognitoIdentityProviderClient;
  const ses = {
    send: async (command: SendEmailCommand) => {
      sent.push(command.input);
      return {};
    },
  };
  const notifier = new EmailNotifier({
    settings,
    cognito,
    userPoolId: "pool",
    ses: ses as unknown as SESv2Client,
    from: "notify@moneybackward.example",
    appUrl: "https://app.example",
  });
  return { settings, looked, sent, ses, notifier };
}

describe("EmailNotifier", () => {
  const verified = { email: "taro@example.com", email_verified: "true" };

  it("mails the message and a link to the page to the User's verified address", async () => {
    const { looked, sent, notifier } = email(verified);
    await notifier.notify(challenge);
    expect(looked).toEqual([{ UserPoolId: "pool", Username: userId }]);
    const message = messageOf(challenge);
    expect(sent).toEqual([
      {
        FromEmailAddress: "notify@moneybackward.example",
        Destination: { ToAddresses: ["taro@example.com"] },
        Content: {
          Simple: {
            Subject: {
              Data: `[MoneyBackward] ${message.title}`,
              Charset: "UTF-8",
            },
            Body: {
              Text: {
                Data: `${message.body}\n\nhttps://app.example/connections/01KC4ZQ6R8S0V7T3W9X2Y5Z1AB/challenge/\n`,
                Charset: "UTF-8",
              },
            },
          },
        },
      },
    ]);
  });

  it("puts the subject on one line, whatever the Connection's name holds", async () => {
    const { sent, notifier } = email(verified);
    await notifier.notify({
      ...failed,
      connection: { ...connection, name: "給与\r\n口座" },
    });
    expect(sent[0]?.Content?.Simple?.Subject?.Data).toBe(
      "[MoneyBackward] 給与 口座の取得に失敗しました",
    );
  });

  it("sends nothing when the User turned email off", async () => {
    const { settings, looked, sent, notifier } = email(verified);
    await settings.setEmail(userId, false);
    await notifier.notify(failed);
    expect(looked).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("sends nothing to an address the User has not verified", async () => {
    const { sent, notifier } = email({ ...verified, email_verified: "false" });
    await notifier.notify(failed);
    expect(sent).toEqual([]);
  });

  it("fails without the address, which SES may put in its message", async () => {
    const { ses, notifier } = email(verified);
    ses.send = async () => {
      throw Object.assign(
        new Error("Email address is not verified: taro@example.com"),
        { name: "MessageRejected" },
      );
    };
    const notified = notifier.notify(failed);
    await expect(notified).rejects.toThrow(
      "The notification email was not sent: MessageRejected",
    );
    await expect(notified).rejects.not.toThrow("taro@example.com");
  });
});
