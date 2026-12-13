import type { LambdaClient } from "@aws-sdk/client-lambda";
import type { CredentialsOwner, DeletionStarter } from "@moneybackward/usecase";
import { invokeAsync } from "./invoke";

/** What the Lambda that deletes a Connection is invoked with. */
export type DeletionEvent = { userId: string; connectionId: string };

/** Starts the run that deletes a Connection in its own Lambda, in the background. */
export class LambdaDeletionStarter implements DeletionStarter {
  constructor(
    private readonly lambda: LambdaClient,
    private readonly functionName: string,
  ) {}

  async start(owner: CredentialsOwner) {
    const event: DeletionEvent = {
      userId: owner.userId,
      connectionId: owner.connectionId,
    };
    await invokeAsync(this.lambda, this.functionName, event);
  }
}
