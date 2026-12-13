import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  DecryptCommand,
  GenerateDataKeyCommand,
  type KMSClient,
} from "@aws-sdk/client-kms";
import type { SealedCredentials } from "@moneybackward/usecase";

/** What a seal holds: the ciphertext, and the data key it was made with, encrypted by KMS. */
export type Sealed = SealedCredentials;

/**
 * Envelope encryption (docs/adr/0006): a fresh KMS data key per seal encrypts `plaintext` with
 * AES-256-GCM. The encryption context binds the data key, so KMS releases it under that context
 * alone.
 */
export async function seal(
  kms: KMSClient,
  keyId: string,
  plaintext: Uint8Array,
  context: Record<string, string>,
): Promise<Sealed> {
  const { Plaintext: key, CiphertextBlob: encryptedDataKey } = await kms.send(
    new GenerateDataKeyCommand({
      KeyId: keyId,
      KeySpec: "AES_256",
      EncryptionContext: context,
    }),
  );
  if (!key || !encryptedDataKey) throw new Error("KMS returned no data key");
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv, {
      authTagLength: 16,
    });
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
    ]);
    return {
      ciphertext: new Uint8Array(ciphertext),
      iv: new Uint8Array(iv),
      tag: new Uint8Array(cipher.getAuthTag()),
      encryptedDataKey,
    };
  } finally {
    key.fill(0);
  }
}

/** Opens what `seal` sealed under the same key and context. The caller zeroes what it returns. */
export async function open(
  kms: KMSClient,
  keyId: string,
  sealed: Sealed,
  context: Record<string, string>,
): Promise<Buffer> {
  // The sealer's 96-bit IV; GCM would take another length and weaken.
  if (sealed.iv.length !== 12) throw new Error("The sealed IV is malformed");
  const { Plaintext: key } = await kms.send(
    new DecryptCommand({
      // Decrypts only under this key, whatever key the ciphertext names.
      KeyId: keyId,
      CiphertextBlob: sealed.encryptedDataKey,
      EncryptionContext: context,
    }),
  );
  if (!key) throw new Error("KMS returned no data key");
  try {
    // A fixed tag length, so a truncated tag cannot pass for a shorter one.
    const decipher = createDecipheriv("aes-256-gcm", key, sealed.iv, {
      authTagLength: 16,
    });
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([
      decipher.update(sealed.ciphertext),
      decipher.final(),
    ]);
  } finally {
    key.fill(0);
  }
}
