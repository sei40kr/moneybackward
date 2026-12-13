import type { ConnectionId, UserId } from "@moneybackward/domain";
import { finishDeletion, giveUpDeletion } from "@moneybackward/usecase";

/** The run's own event, as deleteConnection or an operator invokes it. */
type Run = { userId: string; connectionId: string };

/** What Lambda sends an on-failure destination once it stops retrying a run. */
type GaveUp = { requestPayload: Run | GaveUp };

/** The Lambda that deletes a Connection the User deleted, invoked asynchronously. */
export async function handleConnectionDeletion(
  event: Run,
  deps: Parameters<typeof finishDeletion>[0],
): Promise<void> {
  await finishDeletion(deps, owner(event));
}

/**
 * The deletion's on-failure destination: saves that the deletion failed. Lambda refuses a function
 * as its own destination, so this is a function of its own.
 */
export async function handleDeletionGaveUp(
  event: GaveUp,
  deps: Parameters<typeof giveUpDeletion>[0],
): Promise<void> {
  const run = event.requestPayload;
  // A record of this function's own failure: sending it on would nest it again, without end.
  if ("requestPayload" in run) {
    console.error("Dropped the record of a failed save that a deletion failed");
    return;
  }
  await giveUpDeletion(deps, owner(run));
}

// Only deleteConnection, for the signed-in User, and the operator invoke it.
const owner = ({ userId, connectionId }: Run) => ({
  userId: userId as UserId,
  connectionId: connectionId as ConnectionId,
});
