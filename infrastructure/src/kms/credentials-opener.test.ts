import { createCipheriv, randomBytes } from "node:crypto";
import { GenerateDataKeyCommand } from "@aws-sdk/client-kms";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import type { ConnectionId, Credentials, UserId } from "@moneybackward/domain";
import type {
  CredentialsOwner,
  SealedCredentials,
} from "@moneybackward/usecase";
import { describe, expect, it } from "vitest";
import { credentialsToItem } from "../dynamodb/items";
import { localTable } from "../dynamodb/local";
import { KmsCredentialsOpener } from "./credentials-opener";
import { KmsCredentialsSealer } from "./credentials-sealer";
import { memoryKms } from "./memory-kms";

const table = localTable();
const kms = memoryKms();
const opener = new KmsCredentialsOpener(table.db, table.name, kms, "key");
const sealer = new KmsCredentialsSealer(kms, "key");

const values = { loginId: "taro", password: "s3cret-パスワード" };
const credentials = {
  signInMethod: "loginId",
  values,
} as unknown as Credentials;
const ownerOf = (connectionId: string): CredentialsOwner => ({
  userId: "u1" as UserId,
  connectionId: connectionId as ConnectionId,
});
const store = (owner: CredentialsOwner, sealed: SealedCredentials) =>
  table.db.send(
    new PutCommand({
      TableName: table.name,
      Item: credentialsToItem(owner, sealed),
    }),
  );
/** A copy with the first byte of one field flipped. */
const flip = (sealed: SealedCredentials, field: keyof SealedCredentials) => {
  const bytes = new Uint8Array(sealed[field]);
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  return { ...sealed, [field]: bytes };
};

describe("stored Credentials", () => {
  it("open to what was sealed", async () => {
    const owner = ownerOf("c1");
    await store(owner, await sealer.seal(credentials, owner));
    expect(await opener.open(owner)).toEqual(credentials);
  });

  it("sealed before Sign-in Methods open as the demo Institution's one method", async () => {
    const owner = ownerOf("c0");
    await store(
      owner,
      await sealer.seal(values as unknown as Credentials, owner),
    );
    expect(await opener.open(owner)).toEqual(credentials);
  });

  it("do not open for another Connection", async () => {
    // Sealed for c1, but stored under c2.
    await store(ownerOf("c2"), await sealer.seal(credentials, ownerOf("c1")));
    await expect(opener.open(ownerOf("c2"))).rejects.toThrow();
  });

  it.each(["ciphertext", "iv", "tag"] as const)(
    "do not open once their %s is tampered with",
    async (field) => {
      const owner = ownerOf(`tampered-${field}`);
      await store(owner, flip(await sealer.seal(credentials, owner), field));
      await expect(opener.open(owner)).rejects.toThrow();
    },
  );

  it("do not open with a truncated tag", async () => {
    const owner = ownerOf("truncated");
    const sealed = await sealer.seal(credentials, owner);
    await store(owner, { ...sealed, tag: sealed.tag.subarray(0, 4) });
    await expect(opener.open(owner)).rejects.toThrow();
  });

  it("do not open under another KMS key", async () => {
    const owner = ownerOf("other-key");
    await store(owner, await sealer.seal(credentials, owner));
    const elsewhere = new KmsCredentialsOpener(
      table.db,
      table.name,
      kms,
      "other",
    );
    await expect(elsewhere.open(owner)).rejects.toThrow();
  });

  it("refuse an IV of another length before asking KMS", async () => {
    const owner = ownerOf("long-iv");
    const sealed = await sealer.seal(credentials, owner);
    await store(owner, { ...sealed, iv: new Uint8Array(16) });
    await expect(opener.open(owner)).rejects.toThrow(
      "The sealed IV is malformed",
    );
  });

  it("never quote what they opened to when it is not JSON", async () => {
    const owner = ownerOf("not-json");
    const { Plaintext, CiphertextBlob } = await kms.send(
      new GenerateDataKeyCommand({
        KeyId: "key",
        KeySpec: "AES_256",
        EncryptionContext: { ...owner },
      }),
    );
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Plaintext as Uint8Array, iv, {
      authTagLength: 16,
    });
    const ciphertext = Buffer.concat([
      cipher.update("hunter2 is not JSON", "utf8"),
      cipher.final(),
    ]);
    await store(owner, {
      ciphertext: new Uint8Array(ciphertext),
      iv: new Uint8Array(iv),
      tag: new Uint8Array(cipher.getAuthTag()),
      encryptedDataKey: CiphertextBlob as Uint8Array,
    });
    const error = await opener.open(owner).catch((e: Error) => e);
    expect(error).toEqual(new Error("The opened Credentials are not JSON"));
    expect(String((error as Error).stack)).not.toContain("hunter2");
  });

  it("are refused for a Connection that has none", async () => {
    await expect(opener.open(ownerOf("none"))).rejects.toThrow();
  });
});
