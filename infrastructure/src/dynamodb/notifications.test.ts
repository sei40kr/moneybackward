import type { UserId } from "@moneybackward/domain";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { localTable } from "./local";
import { DynamoDbNotificationSettings } from "./notification-settings";
import { DynamoDbPushSubscriptions } from "./push-subscriptions";

const table = localTable();
const subscription = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
});
const phone = subscription("https://web.push.apple.com/phone");
const laptop = subscription("https://fcm.googleapis.com/fcm/send/laptop");

describe("DynamoDbPushSubscriptions", () => {
  const subscriptions = new DynamoDbPushSubscriptions(table.db, table.name);

  it("keeps each device once, apart from other Users'", async () => {
    const user = "u1" as UserId;
    await subscriptions.add(user, phone);
    await subscriptions.add(user, phone);
    await subscriptions.add(user, laptop);
    await subscriptions.add("u2" as UserId, phone);
    expect(await subscriptions.ofUser(user)).toEqual(
      expect.arrayContaining([phone, laptop]),
    );
    expect(await subscriptions.ofUser(user)).toHaveLength(2);
  });

  it("removes a device by its endpoint, and a missing one quietly", async () => {
    const user = "u3" as UserId;
    await subscriptions.add(user, phone);
    await subscriptions.add(user, laptop);
    await subscriptions.remove(user, phone.endpoint);
    await subscriptions.remove(user, phone.endpoint);
    expect(await subscriptions.ofUser(user)).toEqual([laptop]);
  });

  it("keeps the newest 10 of a User's devices", async () => {
    const user = "u5" as UserId;
    const devices = Array.from({ length: 11 }, (_, i) =>
      subscription(`https://fcm.googleapis.com/fcm/send/device-${i}`),
    );
    for (const device of devices) await subscriptions.add(user, device);
    expect(await subscriptions.ofUser(user)).toEqual(devices.slice(1));
  });

  it("keys a subscription by a minted ID, never by its endpoint", async () => {
    const user = "u4" as UserId;
    await subscriptions.add(user, phone);
    const { Items = [] } = await table.db.send(
      new QueryCommand({
        TableName: table.name,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": "USER#u4" },
      }),
    );
    expect(Items.map(({ SK }) => SK)).toEqual([
      expect.stringMatching(/^PUSH_SUBSCRIPTION#[0-9A-HJKMNP-TV-Z]{26}$/),
    ]);
  });
});

describe("DynamoDbNotificationSettings", () => {
  const settings = new DynamoDbNotificationSettings(table.db, table.name);

  it("has email on until the User turns it off", async () => {
    const user = "u1" as UserId;
    expect(await settings.emailOn(user)).toBe(true);
    await settings.setEmail(user, false);
    expect(await settings.emailOn(user)).toBe(false);
    await settings.setEmail(user, true);
    expect(await settings.emailOn(user)).toBe(true);
  });
});
