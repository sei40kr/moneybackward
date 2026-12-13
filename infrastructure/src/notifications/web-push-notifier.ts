import type { Notification } from "@moneybackward/domain";
import type { Notifier, PushSubscriptions } from "@moneybackward/usecase";
import type { RequestOptions, sendNotification } from "web-push";
import { messageOf } from "./message";
import type { VapidKeys } from "./vapid-keys";

/** web-push's sendNotification, or a stand-in for tests. */
export type SendPush = (
  ...args: Parameters<typeof sendNotification>
) => Promise<unknown>;

/** How long a push service keeps a notification for a device that is off: a day. */
const TTL_SECONDS = 24 * 60 * 60;

/** A push service that has not answered by then is given up on, so it never holds up the sync. */
const SEND_TIMEOUT_MS = 10_000;

/** A push service's answer that the subscription is gone for good. */
const GONE = new Set([404, 410]);

const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && "statusCode" in error
    ? error.statusCode
    : undefined;

/** Sends a Notification to every device the User turned Web Push on for (docs/adr/0016). */
export class WebPushNotifier implements Notifier {
  constructor(
    private readonly deps: {
      subscriptions: PushSubscriptions;
      vapidKeys: () => Promise<VapidKeys>;
      /** Who the push services may contact about our pushes: the web app's URL. */
      subject: string;
      send: SendPush;
      now: () => Date;
    },
  ) {}

  async notify(notification: Notification) {
    const { userId } = notification.connection;
    const subscriptions = await this.deps.subscriptions.ofUser(userId);
    if (subscriptions.length === 0) return;
    const payload = JSON.stringify(messageOf(notification));
    const { about } = notification;
    const options: RequestOptions = {
      vapidDetails: {
        subject: this.deps.subject,
        ...(await this.deps.vapidKeys()),
      },
      // A Challenge is worth nothing once it expires.
      TTL:
        about.kind === "challenge"
          ? Math.max(
              0,
              Math.floor(
                (about.challenge.expiresAt.getTime() -
                  this.deps.now().getTime()) /
                  1000,
              ),
            )
          : TTL_SECONDS,
      urgency: about.kind === "challenge" ? "high" : "normal",
      timeout: SEND_TIMEOUT_MS,
    };
    const failed: unknown[] = [];
    await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          await this.deps.send(subscription, payload, options);
        } catch (error) {
          const status = statusOf(error);
          if (typeof status === "number" && GONE.has(status)) {
            await this.deps.subscriptions.remove(userId, subscription.endpoint);
          } else {
            failed.push(status ?? "no response");
          }
        }
      }),
    );
    // The status alone: web-push's error carries the endpoint, which addresses the device.
    if (failed.length > 0) {
      throw new Error(
        `Web Push failed for ${failed.length} device(s): ${failed.join(", ")}`,
      );
    }
  }
}
