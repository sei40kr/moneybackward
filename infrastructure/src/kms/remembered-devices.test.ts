import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type {
  ConnectionId,
  Credentials,
  RememberedDevice,
  UserId,
} from "@moneybackward/domain";
import type { CredentialsOwner } from "@moneybackward/usecase";
import { describe, expect, it } from "vitest";
import { credentialsToItem } from "../dynamodb/items";
import { connectionSk, credentialsSk, userPk } from "../dynamodb/keys";
import { localTable } from "../dynamodb/local";
import { KmsCredentialsOpener } from "./credentials-opener";
import { KmsCredentialsSealer } from "./credentials-sealer";
import { memoryKms } from "./memory-kms";
import {
  KmsRememberedDevices,
  REMEMBERED_DEVICE_MAX_BYTES,
} from "./remembered-devices";

const table = localTable();
const kms = memoryKms();
const devices = new KmsRememberedDevices(table.db, table.name, kms, "key");
const sealer = new KmsCredentialsSealer(kms, "key");

const credentials = {
  signInMethod: "loginId",
  values: { loginId: "taro", password: "pw" },
} as unknown as Credentials;
const device = JSON.stringify({
  cookies: [{ name: "device", value: "s3cret-端末" }],
  origins: [],
}) as RememberedDevice;
const RUN = "run-1";
const ownerOf = (connectionId: string): CredentialsOwner => ({
  userId: "u1" as UserId,
  connectionId: connectionId as ConnectionId,
});
const keyOf = (owner: CredentialsOwner, sk = credentialsSk) => ({
  PK: userPk(owner.userId),
  SK: sk(owner.connectionId),
});
const put = (Item: Record<string, unknown>) =>
  table.db.send(new PutCommand({ TableName: table.name, Item }));
/** Stores fresh Credentials for the owner, as adding a Connection or replacing them does. */
const storeCredentials = async (owner: CredentialsOwner) =>
  put(credentialsToItem(owner, await sealer.seal(credentials, owner)));
/** Saves the Connection with a lease `token` holds, expiring `inMs` from now. */
const lease = (owner: CredentialsOwner, token = RUN, inMs = 60_000) =>
  put({
    ...keyOf(owner, connectionSk),
    syncLease: {
      token,
      expiresAt: new Date(Date.now() + inMs).toISOString(),
    },
  });
/** A Connection with Credentials, whose lease RUN holds. */
const syncing = async (connectionId: string) => {
  const owner = ownerOf(connectionId);
  await storeCredentials(owner);
  await lease(owner);
  return owner;
};
const itemOf = async (owner: CredentialsOwner) =>
  (
    await table.db.send(
      new GetCommand({ TableName: table.name, Key: keyOf(owner) }),
    )
  ).Item;

describe("a Remembered Device", () => {
  it("is recalled as it was kept, beside Credentials that still open", async () => {
    const owner = await syncing("c1");
    expect(await devices.recall(owner)).toBeUndefined();

    await devices.remember(owner, RUN, device);
    expect(await devices.recall(owner)).toBe(device);
    const opener = new KmsCredentialsOpener(table.db, table.name, kms, "key");
    expect(await opener.open(owner)).toEqual(credentials);
  });

  it("is stored sealed", async () => {
    const owner = await syncing("sealed");
    await devices.remember(owner, RUN, device);
    const stored = JSON.stringify(await itemOf(owner), (_, value) =>
      value instanceof Uint8Array
        ? Buffer.from(value).toString("latin1")
        : value,
    );
    expect(stored).not.toContain("s3cret");
  });

  it("goes when the Credentials are replaced", async () => {
    const owner = await syncing("replaced");
    await devices.remember(owner, RUN, device);
    await storeCredentials(owner);
    expect(await devices.recall(owner)).toBeUndefined();
  });

  it("goes when the sync forgets it, as often as it does", async () => {
    const owner = await syncing("forgotten");
    await devices.remember(owner, RUN, device);
    await devices.forget(owner, RUN);
    expect(await devices.recall(owner)).toBeUndefined();
    await devices.forget(owner, RUN);
  });

  it("is not kept for a Connection whose Credentials are gone", async () => {
    const owner = ownerOf("gone");
    await lease(owner);
    await devices.remember(owner, RUN, device);
    expect(await itemOf(owner)).toBeUndefined();
  });

  it.each([
    ["another run holds the lease", "run-2", 60_000],
    ["the run's lease expired", RUN, -1_000],
  ])("is neither kept nor forgotten once %s", async (_, token, inMs) => {
    const owner = await syncing(`lease-${token}-${inMs}`);
    await devices.remember(owner, RUN, device);
    await lease(owner, token, inMs);
    await devices.remember(owner, RUN, "late" as RememberedDevice);
    await devices.forget(owner, RUN);
    expect(await devices.recall(owner)).toBe(device);
  });

  it("does not open for another Connection", async () => {
    const [kept, copied] = [await syncing("from"), await syncing("to")];
    await devices.remember(kept, RUN, device);
    await put({
      ...(await itemOf(kept)),
      SK: credentialsSk(copied.connectionId),
    });
    await expect(devices.recall(copied)).rejects.toThrow();
  });

  it("does not open beside Credentials other than those it was kept with", async () => {
    const owner = await syncing("rebound");
    await devices.remember(owner, RUN, device);
    const { rememberedDevice } = (await itemOf(owner)) ?? {};
    await storeCredentials(owner);
    await put({ ...(await itemOf(owner)), rememberedDevice });
    await expect(devices.recall(owner)).rejects.toThrow();
  });

  it("is not opened as Credentials, nor Credentials as it", async () => {
    const owner = await syncing("swapped");
    await devices.remember(owner, RUN, device);
    const item = (await itemOf(owner)) ?? {};
    const sealedDevice = item.rememberedDevice as Record<string, unknown>;
    await put({
      ...item,
      ...sealedDevice,
      rememberedDevice: {
        ciphertext: item.ciphertext,
        iv: item.iv,
        tag: item.tag,
        encryptedDataKey: item.encryptedDataKey,
      },
    });
    const opener = new KmsCredentialsOpener(table.db, table.name, kms, "key");
    await expect(opener.open(owner)).rejects.toThrow();
    await expect(devices.recall(owner)).rejects.toThrow();
  });

  it(`is refused past ${REMEMBERED_DEVICE_MAX_BYTES} bytes, leaving the one kept`, async () => {
    const owner = await syncing("large");
    await devices.remember(owner, RUN, device);
    const large = "x".repeat(
      REMEMBERED_DEVICE_MAX_BYTES + 1,
    ) as RememberedDevice;
    await expect(devices.remember(owner, RUN, large)).rejects.toThrow();
    expect(await devices.recall(owner)).toBe(device);
  });

  it(`is kept at ${REMEMBERED_DEVICE_MAX_BYTES} bytes, within DynamoDB's item limit`, async () => {
    const owner = await syncing("largest");
    const largest = "x".repeat(REMEMBERED_DEVICE_MAX_BYTES) as RememberedDevice;
    await devices.remember(owner, RUN, largest);
    expect(await devices.recall(owner)).toBe(largest);
  });
});
