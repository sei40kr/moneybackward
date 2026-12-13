import {
  GetSecretValueCommand,
  type SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

/** The VAPID key pair Web Push signs with, base64url as web-push takes them (docs/adr/0016). */
export type VapidKeys = { publicKey: string; privateKey: string };

/** Reads the key pair from its secret the first time it is needed, then keeps it. */
export function vapidKeysFrom(
  client: SecretsManagerClient,
  secretId: string,
): () => Promise<VapidKeys> {
  let keys: Promise<VapidKeys> | undefined;
  return () => {
    keys ??= read(client, secretId).catch((error: unknown) => {
      // The next notification tries again.
      keys = undefined;
      throw error;
    });
    return keys;
  };
}

async function read(
  client: SecretsManagerClient,
  secretId: string,
): Promise<VapidKeys> {
  const { SecretString } = await client.send(
    new GetSecretValueCommand({ SecretId: secretId }),
  );
  const { publicKey, privateKey } = JSON.parse(
    SecretString ?? "{}",
  ) as Partial<VapidKeys>;
  if (typeof publicKey !== "string" || typeof privateKey !== "string") {
    throw new Error("The VAPID secret holds no key pair");
  }
  return { publicKey, privateKey };
}
