// The custom resource that fills the VAPID secret (notifications.ts), on the Provider framework.
import { generateKeyPairSync } from "node:crypto";
import {
  GetSecretValueCommand,
  PutSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

type Event = {
  RequestType: "Create" | "Update" | "Delete";
  PhysicalResourceId?: string;
  ResourceProperties: { SecretId: string };
};

const secrets = new SecretsManagerClient({});

/** A P-256 key pair as web-push takes it: the uncompressed public point and the private scalar. */
function newKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const { x, y } = publicKey.export({ format: "jwk" });
  const { d } = privateKey.export({ format: "jwk" });
  if (!x || !y || !d) throw new Error("The key pair has no coordinates");
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, "base64url"),
    Buffer.from(y, "base64url"),
  ]);
  return { publicKey: point.toString("base64url"), privateKey: d };
}

/** The key pair the secret holds, or undefined when it holds none, as when it was just created. */
async function held(secretId: string) {
  const { SecretString } = await secrets.send(
    new GetSecretValueCommand({ SecretId: secretId }),
  );
  try {
    const keys = JSON.parse(SecretString ?? "") as Record<string, unknown>;
    return typeof keys.publicKey === "string" &&
      typeof keys.privateKey === "string"
      ? { publicKey: keys.publicKey }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Makes a key pair only when the secret holds none, so an update or a rerun never replaces the
 * key every device subscribed with. Deleting leaves the secret to its own removal policy.
 */
export async function onEvent(event: Event) {
  const secretId = event.ResourceProperties.SecretId;
  if (event.RequestType === "Delete") {
    return { PhysicalResourceId: event.PhysicalResourceId };
  }
  let keys = await held(secretId);
  if (!keys) {
    const made = newKeyPair();
    await secrets.send(
      new PutSecretValueCommand({
        SecretId: secretId,
        SecretString: JSON.stringify(made),
      }),
    );
    keys = { publicKey: made.publicKey };
  }
  return { PhysicalResourceId: secretId, Data: { publicKey: keys.publicKey } };
}
