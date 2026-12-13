import type { NotificationSettings } from "../../generated/graphql";
import {
  err,
  type NotificationsPort,
  ok,
  type Result,
  type ThisDevice,
} from "../../ports";
import type { Call } from "./call";

const SETTINGS = "email pushPublicKey";

/** The service worker that shows a push, built from src/sw.ts. */
const WORKER = "/sw.js";

const supported = () =>
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/** A base64url key as PushManager takes it. */
const keyBytes = (base64url: string) =>
  Uint8Array.from(
    atob(base64url.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );

const subscriptionOf = async () =>
  (
    await navigator.serviceWorker.getRegistration(WORKER)
  )?.pushManager.getSubscription() ?? null;

/**
 * The Screen API, and this browser's Push API for this device's Web Push. Permission is asked only
 * by setThisDevice(true), from the User's click.
 */
export function createBrowserNotifications(call: Call): NotificationsPort {
  const settings = async (query: string, variables?: object) => {
    const result = await call(
      query,
      variables,
      (data: Record<string, NotificationSettings>) =>
        Object.values(data)[0] as NotificationSettings,
    );
    return result.ok ? result : err("failed" as const);
  };
  const succeeded = async (query: string, variables: object) =>
    (await call(query, variables, () => true)).ok;
  /** Tells the server of the subscription; telling it again changes nothing. */
  const subscribe = (subscription: PushSubscription) => {
    const { endpoint, keys } = subscription.toJSON();
    return endpoint && keys?.p256dh && keys.auth
      ? succeeded(
          "mutation ($input: PushSubscriptionInput!) { subscribePush(input: $input) }",
          { input: { endpoint, p256dh: keys.p256dh, auth: keys.auth } },
        )
      : Promise.resolve(false);
  };

  async function thisDevice(): Promise<ThisDevice> {
    if (!supported()) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    if (Notification.permission !== "granted") return "off";
    const subscription = await subscriptionOf();
    if (!subscription) return "off";
    // The browser may have renewed it while no page was open to tell the server (src/sw.ts).
    await subscribe(subscription);
    return "on";
  }

  async function turnOn(): Promise<Result<ThisDevice, "blocked" | "failed">> {
    const permission = await Notification.requestPermission();
    if (permission === "denied") return err("blocked");
    // The User closed the prompt without answering.
    if (permission !== "granted") return ok("off");
    const found = await settings(
      `query { notificationSettings { ${SETTINGS} } }`,
    );
    if (!found.ok) return found;
    const registration = await navigator.serviceWorker.register(WORKER);
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(found.value.pushPublicKey),
    });
    if (await subscribe(subscription)) return ok("on");
    // Unknown to the server, it would never be sent anything.
    await subscription.unsubscribe();
    return err("failed");
  }

  async function turnOff(): Promise<Result<ThisDevice, "failed">> {
    const subscription = await subscriptionOf();
    if (subscription) {
      // The server first: once the browser drops it, nothing names it to the server again.
      const sent = await succeeded(
        "mutation ($endpoint: String!) { unsubscribePush(endpoint: $endpoint) }",
        { endpoint: subscription.endpoint },
      );
      if (!sent) return err("failed");
      await subscription.unsubscribe();
    }
    return ok("off");
  }

  return {
    email: async () => {
      const found = await settings(
        `query { notificationSettings { ${SETTINGS} } }`,
      );
      return found.ok ? ok(found.value.email) : found;
    },
    setEmail: async (on) => {
      const set = await settings(
        `mutation ($enabled: Boolean!) { setEmailNotifications(enabled: $enabled) { ${SETTINGS} } }`,
        { enabled: on },
      );
      return set.ok ? ok(set.value.email) : set;
    },
    thisDevice,
    setThisDevice: async (on) => {
      if (!supported()) return err("failed");
      try {
        return await (on ? turnOn() : turnOff());
      } catch {
        return err("failed");
      }
    },
    // The server's copy, if another User's, goes once its push service answers 410 for it.
    dropThisDevice: async () => {
      if (!supported()) return;
      await subscriptionOf()
        .then((subscription) => subscription?.unsubscribe())
        .catch(() => undefined);
    },
  };
}
