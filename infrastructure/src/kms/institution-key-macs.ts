import { GenerateMacCommand, type KMSClient } from "@aws-sdk/client-kms";
import type { InstitutionKeyMacs } from "@moneybackward/usecase";

/**
 * HMAC-SHA-256 under a KMS HMAC key, which never leaves KMS and whose key policy lets only the sync
 * use it (docs/adr/0006), so the MAC of an account number cannot be brute-forced from the table.
 */
export class KmsInstitutionKeyMacs implements InstitutionKeyMacs {
  constructor(
    private readonly kms: KMSClient,
    private readonly keyId: string,
  ) {}

  async mac(key: string): Promise<string> {
    const { Mac } = await this.kms.send(
      new GenerateMacCommand({
        KeyId: this.keyId,
        MacAlgorithm: "HMAC_SHA_256",
        Message: new TextEncoder().encode(key),
      }),
    );
    if (!Mac) throw new Error("KMS returned no MAC");
    return Buffer.from(Mac).toString("base64url");
  }
}
