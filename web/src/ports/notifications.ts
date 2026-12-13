import type { Result } from "./result";

/**
 * Web Push on this device: not offered by its browser, refused in the browser's settings, or
 * turned off or on.
 */
export type ThisDevice = "unsupported" | "blocked" | "off" | "on";

/** How the signed-in User is notified of Challenges and of failures that need them. */
export interface NotificationsPort {
  /** Whether email notifications are on. */
  email(): Promise<Result<boolean, "failed">>;
  /** Returns whether they are on now. */
  setEmail(on: boolean): Promise<Result<boolean, "failed">>;
  /** Asks nothing of the User: it only reads where this device stands. */
  thisDevice(): Promise<ThisDevice>;
  /**
   * Turns Web Push on or off for this device. Turning it on asks the browser's permission, so call
   * it from the User's click. Returns where the device stands now.
   */
  setThisDevice(on: boolean): Promise<Result<ThisDevice, "blocked" | "failed">>;
  /**
   * Turns Web Push off in this browser alone, telling the server nothing, as when a User signs in
   * where another may have turned it on: the browser holds one subscription for whoever signed in.
   * Never fails.
   */
  dropThisDevice(): Promise<void>;
}
