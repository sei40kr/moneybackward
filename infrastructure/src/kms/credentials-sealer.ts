import type { KMSClient } from "@aws-sdk/client-kms";
import type { Credentials } from "@moneybackward/domain";
import type {
  CredentialsOwner,
  CredentialsSealer,
  SealedCredentials,
} from "@moneybackward/usecase";
import { seal } from "./envelope";

/** KMS releases a data key only for the owner it was made for (docs/adr/0006). */
export const encryptionContext = (owner: CredentialsOwner) => ({
  userId: owner.userId,
  connectionId: owner.connectionId,
});

/** Seals Credentials by envelope encryption, so KMS opens them for their Connection alone. */
export class KmsCredentialsSealer implements CredentialsSealer {
  constructor(
    private readonly kms: KMSClient,
    private readonly keyId: string,
  ) {}

  seal(
    credentials: Credentials,
    owner: CredentialsOwner,
  ): Promise<SealedCredentials> {
    return seal(
      this.kms,
      this.keyId,
      Buffer.from(JSON.stringify(credentials), "utf8"),
      encryptionContext(owner),
    );
  }
}
