import {
  type Notification,
  ok,
  type PushSubscription,
  pushSubscription,
  type Result,
  type UserId,
} from "@moneybackward/domain";

/** One way of telling the User, such as Web Push or email. */
export interface Notifier {
  notify(notification: Notification): Promise<void>;
}

/**
 * The longest notifyAll waits for the notifiers, so a sync waiting on them neither runs past its
 * deadline nor eats into a Challenge's Answer Window by more.
 */
export const NOTIFY_LIMIT_MS = 15_000;

/**
 * Tells the User through every notifier at once. A notifier that fails, or is still sending after
 * NOTIFY_LIMIT_MS, is logged and abandoned, and the rest still send; nothing here throws, so a
 * failed notification never changes what the caller did.
 */
export async function notifyAll(
  notifiers: readonly Notifier[],
  notification: Notification | undefined,
): Promise<void> {
  if (!notification) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The notifier took too long")),
      NOTIFY_LIMIT_MS,
    );
  });
  try {
    const sent = await Promise.allSettled(
      notifiers.map((notifier) =>
        Promise.race([notifier.notify(notification), limit]),
      ),
    );
    for (const result of sent) {
      if (result.status === "rejected") {
        // The error alone: the Notification holds the Connection's name.
        console.error("A notification was not sent", result.reason);
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Each device the User turned Web Push on for. */
export interface PushSubscriptions {
  /**
   * Adds the device's subscription; adding an endpoint the User already holds changes nothing.
   * Past PUSH_SUBSCRIPTIONS_PER_USER, the oldest go.
   */
  add(userId: UserId, subscription: PushSubscription): Promise<void>;
  /** Removes the subscription with the endpoint; removing a missing one changes nothing. */
  remove(userId: UserId, endpoint: string): Promise<void>;
  ofUser(userId: UserId): Promise<PushSubscription[]>;
}

/** Which ways of telling them the User turned on, besides each device's Web Push. */
export interface NotificationSettings {
  /** On until the User turns it off. */
  emailOn(userId: UserId): Promise<boolean>;
  setEmail(userId: UserId, on: boolean): Promise<void>;
}

/** Turns Web Push on for the User's device, once its subscription checks out. */
export async function subscribePush(
  deps: { pushSubscriptions: PushSubscriptions },
  userId: UserId,
  input: { endpoint: string; p256dh: string; auth: string },
): Promise<Result<void, "invalidSubscription">> {
  const parsed = pushSubscription(input);
  if (!parsed.ok) return parsed;
  await deps.pushSubscriptions.add(userId, parsed.value);
  return ok(undefined);
}
