import { describe, expect, it } from "vitest";
import { pushSubscription } from "./index";

const p256dh = `B${"A".repeat(86)}`;
const auth = "A".repeat(22);
const parse = (endpoint: string, keys = { p256dh, auth }) =>
  pushSubscription({ endpoint, ...keys });

describe("pushSubscription", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
  ])("takes an endpoint of a known push service: %s", (endpoint) => {
    expect(parse(endpoint)).toEqual({
      ok: true,
      value: { endpoint, keys: { p256dh, auth } },
    });
  });

  it.each([
    ["plain http", "http://fcm.googleapis.com/fcm/send/abc"],
    ["another host", "https://example.com/push"],
    ["a host that only ends like one", "https://evilpush.apple.com/x"],
    [
      "a host that only starts like one",
      "https://fcm.googleapis.com.evil.example/x",
    ],
    ["another port", "https://fcm.googleapis.com:8443/fcm/send/abc"],
    ["user info", "https://a@fcm.googleapis.com/fcm/send/abc"],
    ["an internal address", "https://169.254.169.254/latest/meta-data"],
    ["no URL", "fcm.googleapis.com/fcm/send/abc"],
    ["a long one", `https://fcm.googleapis.com/${"a".repeat(2048)}`],
  ])("refuses %s", (_, endpoint) => {
    expect(parse(endpoint)).toEqual({
      ok: false,
      error: "invalidSubscription",
    });
  });

  it.each([
    ["a short key", { p256dh: p256dh.slice(1), auth }],
    ["a key that is not base64url", { p256dh: `${p256dh.slice(1)}+`, auth }],
    ["a long auth secret", { p256dh, auth: `${auth}AA` }],
    ["padding", { p256dh, auth: `${auth.slice(2)}==` }],
  ])("refuses %s", (_, keys) => {
    expect(parse("https://fcm.googleapis.com/fcm/send/abc", keys).ok).toBe(
      false,
    );
  });
});
