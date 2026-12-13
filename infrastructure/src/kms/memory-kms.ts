import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  DecryptCommand,
  GenerateDataKeyCommand,
  GenerateMacCommand,
  type KMSClient,
} from "@aws-sdk/client-kms";

/**
 * Stands in for KMS: hands out data keys and releases one only for the key and context it was made
 * with, and computes HMACs under a secret of each key's own.
 */
export function memoryKms() {
  const secrets = new Map<string | undefined, Buffer>();
  const keys = new Map<
    string,
    { key: Buffer; keyId: string | undefined; context: string }
  >();
  const send = async (command: unknown) => {
    if (command instanceof GenerateDataKeyCommand) {
      const id = randomUUID();
      const key = randomBytes(32);
      keys.set(id, {
        key: Buffer.from(key),
        keyId: command.input.KeyId,
        context: JSON.stringify(command.input.EncryptionContext),
      });
      return {
        Plaintext: new Uint8Array(key),
        CiphertextBlob: new TextEncoder().encode(id),
      };
    }
    if (command instanceof GenerateMacCommand) {
      const { KeyId, MacAlgorithm, Message } = command.input;
      if (MacAlgorithm !== "HMAC_SHA_256" || !Message) {
        throw new Error("InvalidKeyUsageException");
      }
      const secret = secrets.get(KeyId) ?? randomBytes(32);
      secrets.set(KeyId, secret);
      return {
        Mac: new Uint8Array(
          createHmac("sha256", secret).update(Message).digest(),
        ),
      };
    }
    if (command instanceof DecryptCommand) {
      const id = new TextDecoder().decode(command.input.CiphertextBlob);
      const entry = keys.get(id);
      if (
        !entry ||
        entry.keyId !== command.input.KeyId ||
        entry.context !== JSON.stringify(command.input.EncryptionContext)
      ) {
        throw new Error("InvalidCiphertextException");
      }
      return { Plaintext: new Uint8Array(entry.key) };
    }
    throw new Error("unexpected command");
  };
  return { send } as unknown as KMSClient;
}
