import type { LambdaClient } from "@aws-sdk/client-lambda";
import type { CredentialsOwner, SyncStarter } from "@moneybackward/usecase";
import { invokeAsync } from "./invoke";
import type { SyncEvent } from "./sync-event";

/** Starts a manual sync in the sync Lambda, in the background. */
export class LambdaSyncStarter implements SyncStarter {
  constructor(
    private readonly lambda: LambdaClient,
    private readonly functionName: string,
  ) {}

  async start(owner: CredentialsOwner) {
    const event: SyncEvent = {
      userId: owner.userId,
      connectionId: owner.connectionId,
      trigger: "manual",
    };
    await invokeAsync(this.lambda, this.functionName, event);
  }
}
