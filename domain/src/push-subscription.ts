import { err, ok, type Result } from "./result";

/** One device's Web Push, as its browser gave it: where to send, and the keys to encrypt with. */
/**
 * The most devices a User keeps Web Push on for; a device subscribed past it takes the place of
 * the one subscribed longest ago. A browser that lost its subscription without unsubscribing
 * leaves it behind until its push service says it is gone, which takes a send.
 */
export const PUSH_SUBSCRIPTIONS_PER_USER = 10;

export type PushSubscription = {
  /** The push service's address for this device; the sync POSTs to it. */
  endpoint: string;
  keys: {
    /** The device's P-256 public key, base64url. */
    p256dh: string;
    /** The device's auth secret, base64url. */
    auth: string;
  };
};

/**
 * The push services browsers subscribe with. The sync POSTs to the endpoint, so any other host
 * would make it a request forger (docs/adr/0016).
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** Push services' endpoints run to a few hundred characters. */
const ENDPOINT_MAX_LENGTH = 2048;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** An uncompressed P-256 point, 65 bytes, is 87 characters of base64url without padding. */
const isP256Key = (key: string) => key.length === 87 && BASE64URL.test(key);
/** A 16-byte auth secret is 22 characters of base64url without padding. */
const isAuthSecret = (key: string) => key.length === 22 && BASE64URL.test(key);

function isPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > ENDPOINT_MAX_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    PUSH_HOSTS.some((host) => host.test(url.hostname))
  );
}

/** A device's subscription as the screen sent it, checked before anything sends to it. */
export function pushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
}): Result<PushSubscription, "invalidSubscription"> {
  const { endpoint, p256dh, auth } = input;
  if (!isPushEndpoint(endpoint) || !isP256Key(p256dh) || !isAuthSecret(auth)) {
    return err("invalidSubscription");
  }
  return ok({ endpoint, keys: { p256dh, auth } });
}
