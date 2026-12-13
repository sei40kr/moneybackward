import { createHash } from "node:crypto";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import type { KMSClient } from "@aws-sdk/client-kms";
import {
  type DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { RememberedDevice } from "@moneybackward/domain";
import type {
  CredentialsOwner,
  RememberedDevices,
} from "@moneybackward/usecase";
import {
  credentialsFromItem,
  REMEMBERED_DEVICE,
  rememberedDeviceFromItem,
} from "../dynamodb/items";
import { connectionSk, credentialsSk, userPk } from "../dynamodb/keys";
import { encryptionContext } from "./credentials-sealer";
import { open, seal } from "./envelope";

/**
 * The largest Remembered Device kept, in UTF-8 bytes. It shares the Credentials' item, which
 * DynamoDB caps at 400 KB. An Institution's sign-in page leaves at most about 8 KB (docs/adr/0018).
 */
export const REMEMBERED_DEVICE_MAX_BYTES = 256 * 1024;

/**
 * Sets a Remembered Device apart from Credentials, which KMS opens under neither's context, and
 * binds it to the Credentials it was kept with: it opens beside no others. The key policy lets
 * only the sync make a data key under such a context (docs/adr/0018).
 */
const deviceContext = (
  owner: CredentialsOwner,
  credentialsDataKey: Uint8Array,
) => ({
  ...encryptionContext(owner),
  purpose: "rememberedDevice",
  credentials: createHash("sha256")
    .update(credentialsDataKey)
    .digest("base64url"),
});

/** Keeps each Connection's Remembered Device sealed on its Credentials item (docs/adr/0018). */
export class KmsRememberedDevices implements RememberedDevices {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly kms: KMSClient,
    private readonly keyId: string,
  ) {}

  private async credentialsItem(owner: CredentialsOwner) {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: {
          PK: userPk(owner.userId),
          SK: credentialsSk(owner.connectionId),
        },
        ConsistentRead: true,
      }),
    );
    return Item;
  }

  async recall(owner: CredentialsOwner) {
    const item = await this.credentialsItem(owner);
    const sealed = item && rememberedDeviceFromItem(item);
    if (!item || !sealed) return undefined;
    const plaintext = await open(
      this.kms,
      this.keyId,
      sealed,
      deviceContext(owner, credentialsFromItem(item).encryptedDataKey),
    );
    try {
      return plaintext.toString("utf8") as RememberedDevice;
    } finally {
      plaintext.fill(0);
    }
  }

  async remember(
    owner: CredentialsOwner,
    runId: string,
    device: RememberedDevice,
  ) {
    const plaintext = Buffer.from(device, "utf8");
    try {
      if (plaintext.length > REMEMBERED_DEVICE_MAX_BYTES) {
        throw new Error(
          `The Remembered Device is ${plaintext.length} bytes, over ${REMEMBERED_DEVICE_MAX_BYTES}`,
        );
      }
      const item = await this.credentialsItem(owner);
      // Without its Credentials, the Connection is deleted or being deleted.
      if (!item) return;
      const { encryptedDataKey } = credentialsFromItem(item);
      const sealed = await seal(
        this.kms,
        this.keyId,
        plaintext,
        deviceContext(owner, encryptedDataKey),
      );
      await this.whileLeased(owner, runId, {
        UpdateExpression: "SET #device = :sealed",
        // The Credentials it was sealed for, still.
        ConditionExpression: "encryptedDataKey = :dataKey",
        ExpressionAttributeNames: { "#device": REMEMBERED_DEVICE },
        ExpressionAttributeValues: {
          ":sealed": sealed,
          ":dataKey": encryptedDataKey,
        },
      });
    } finally {
      plaintext.fill(0);
    }
  }

  forget(owner: CredentialsOwner, runId: string) {
    return this.whileLeased(owner, runId, {
      UpdateExpression: "REMOVE #device",
      ConditionExpression: "attribute_exists(PK)",
      ExpressionAttributeNames: { "#device": REMEMBERED_DEVICE },
    });
  }

  /**
   * Updates the Credentials item as `update` says, only while the run holds the Connection's lease,
   * unexpired: new Credentials need it lapsed (DynamoDbConnections.replaceCredentials), and a run
   * that let it lapse may be one left behind past its deadline. Otherwise changes nothing.
   */
  private async whileLeased(
    owner: CredentialsOwner,
    runId: string,
    update: {
      UpdateExpression: string;
      ConditionExpression: string;
      ExpressionAttributeNames: Record<string, string>;
      ExpressionAttributeValues?: Record<string, unknown>;
    },
  ) {
    const PK = userPk(owner.userId);
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              ConditionCheck: {
                TableName: this.tableName,
                Key: { PK, SK: connectionSk(owner.connectionId) },
                ConditionExpression:
                  "syncLease.#token = :token AND syncLease.expiresAt > :now",
                ExpressionAttributeNames: { "#token": "token" },
                ExpressionAttributeValues: {
                  ":token": runId,
                  ":now": new Date().toISOString(),
                },
              },
            },
            {
              Update: {
                TableName: this.tableName,
                Key: { PK, SK: credentialsSk(owner.connectionId) },
                ...update,
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (!(error instanceof TransactionCanceledException)) throw error;
      const reasons = error.CancellationReasons ?? [];
      // Anything but a failed condition, such as a conflict, is the store's own failure.
      if (
        !reasons.some(({ Code }) => Code === "ConditionalCheckFailed") ||
        reasons.some(
          ({ Code }) => Code !== "ConditionalCheckFailed" && Code !== "None",
        )
      ) {
        throw error;
      }
    }
  }
}
