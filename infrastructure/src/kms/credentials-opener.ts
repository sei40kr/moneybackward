import type { KMSClient } from "@aws-sdk/client-kms";
import { type DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import type { Credentials } from "@moneybackward/domain";
import type {
  CredentialsOpener,
  CredentialsOwner,
} from "@moneybackward/usecase";
import { credentialsFromItem } from "../dynamodb/items";
import { credentialsSk, userPk } from "../dynamodb/keys";
import { encryptionContext } from "./credentials-sealer";
import { open } from "./envelope";

/** Reads a Connection's sealed Credentials and opens them. KMS refuses Decrypt to every role but the sync's (docs/adr/0006). */
export class KmsCredentialsOpener implements CredentialsOpener {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly kms: KMSClient,
    private readonly keyId: string,
  ) {}

  async open(owner: CredentialsOwner): Promise<Credentials> {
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
    // A Connection is saved in one transaction with its Credentials (DynamoDbConnections.add).
    if (!Item) throw new Error("The Connection has no Credentials");
    const plaintext = await open(
      this.kms,
      this.keyId,
      credentialsFromItem(Item),
      encryptionContext(owner),
    );
    try {
      let opened: Credentials | Record<string, string>;
      try {
        opened = JSON.parse(plaintext.toString("utf8"));
      } catch {
        // JSON.parse quotes the text it failed on, which would be the Credentials.
        throw new Error("The opened Credentials are not JSON");
      }
      // Sealed before Sign-in Methods, when the demo Institution was the only one: its one method.
      return "signInMethod" in opened
        ? (opened as Credentials)
        : ({ signInMethod: "loginId", values: opened } as Credentials);
    } finally {
      plaintext.fill(0);
    }
  }
}
