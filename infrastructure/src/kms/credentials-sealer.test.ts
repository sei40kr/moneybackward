import { createDecipheriv, randomBytes } from "node:crypto";
import { GenerateDataKeyCommand, type KMSClient } from "@aws-sdk/client-kms";
import type { ConnectionId, Credentials, UserId } from "@moneybackward/domain";
import { expect, it } from "vitest";
import { KmsCredentialsSealer } from "./credentials-sealer";

/** Stands in for KMS: hands out data keys and remembers each one with the context it was made for. */
function memoryKms() {
  const keys: { key: Buffer; context: unknown; encrypted: Uint8Array }[] = [];
  const send = async (command: unknown) => {
    if (!(command instanceof GenerateDataKeyCommand)) {
      throw new Error("unexpected command");
    }
    const key = randomBytes(32);
    const encrypted = randomBytes(16);
    keys.push({
      key: Buffer.from(key),
      context: command.input.EncryptionContext,
      encrypted,
    });
    return { Plaintext: new Uint8Array(key), CiphertextBlob: encrypted };
  };
  return { kms: { send } as unknown as KMSClient, keys };
}

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const values = { loginId: "taro", password: "s3cret-パスワード" };
const credentials = {
  signInMethod: "loginId",
  values,
} as unknown as Credentials;

it("seals with a data key made for the owner, which opens them again", async () => {
  const { kms, keys } = memoryKms();
  const sealed = await new KmsCredentialsSealer(kms, "key").seal(
    credentials,
    owner,
  );
  const [made] = keys;
  expect(made?.context).toEqual({ userId: "u1", connectionId: "c1" });
  expect(sealed.encryptedDataKey).toEqual(made?.encrypted);

  // What the sync will do once KMS hands it the data key back.
  const decipher = createDecipheriv(
    "aes-256-gcm",
    made?.key as Buffer,
    sealed.iv,
    { authTagLength: 16 },
  );
  decipher.setAuthTag(sealed.tag);
  const plaintext = Buffer.concat([
    decipher.update(sealed.ciphertext),
    decipher.final(),
  ]);
  expect(JSON.parse(plaintext.toString("utf8"))).toEqual(credentials);
});

it("leaves no plain text and never reuses an IV", async () => {
  const { kms } = memoryKms();
  const sealer = new KmsCredentialsSealer(kms, "key");
  const [first, second] = await Promise.all([
    sealer.seal(credentials, owner),
    sealer.seal(credentials, owner),
  ]);
  const bytes = Buffer.concat(Object.values(first ?? {}));
  for (const value of Object.values(values)) {
    expect(bytes.includes(Buffer.from(value))).toBe(false);
  }
  expect(first?.iv).not.toEqual(second?.iv);
});
