import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import type { Connection } from "@moneybackward/domain";
import type { ConnectionChanges } from "@moneybackward/usecase";
import { SignatureV4 } from "@smithy/signature-v4";

/** Long enough for AppSync to answer; a sync never waits longer on a change it only reports. */
const TIMEOUT_MS = 5_000;

const PUBLISH = `mutation ($input: ConnectionChangeInput!) {
  publishConnectionChange(input: $input) { userId connectionId status }
}`;

/**
 * Publishes each change through the Screen API's IAM-only mutation, signed as the sync's role
 * (docs/adr/0008). Runs in Node, unlike the JS resolvers beside it.
 */
export class AppSyncConnectionChanges implements ConnectionChanges {
  private readonly signer: SignatureV4;

  constructor(
    private readonly url: string,
    region: string,
    credentials: ConstructorParameters<
      typeof SignatureV4
    >[0]["credentials"] = defaultProvider(),
    private readonly send: typeof fetch = fetch,
  ) {
    this.signer = new SignatureV4({
      service: "appsync",
      region,
      credentials,
      sha256: Sha256,
    });
  }

  async publish(connection: Connection) {
    const body = JSON.stringify({
      query: PUBLISH,
      variables: {
        input: {
          userId: connection.userId,
          connectionId: connection.id,
          status: connection.status.kind,
        },
      },
    });
    const { protocol, hostname, pathname } = new URL(this.url);
    const signed = await this.signer.sign({
      method: "POST",
      protocol,
      hostname,
      path: pathname,
      headers: { host: hostname, "content-type": "application/json" },
      body,
    });
    const response = await this.send(this.url, {
      method: "POST",
      headers: signed.headers,
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // GraphQL reports a refusal in a 200 response's errors.
    const { errors } = (await response.json()) as { errors?: unknown[] };
    if (!response.ok || errors) {
      throw new Error(
        `publishConnectionChange failed with ${response.status}: ${JSON.stringify(errors)}`,
      );
    }
  }
}
