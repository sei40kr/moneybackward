import {
  debitWindow,
  err,
  isDeleting,
  notificationFor,
  ok,
  type Result,
} from "@moneybackward/domain";
import type { ChallengeAnswers, ChallengeImages } from "./challenges";
import type { Connections } from "./connections";
import type { CredentialsOwner } from "./credentials";
import { type Notifier, notifyAll } from "./notifications";
import { type MatchDeps, matchOffsetsAround } from "./offsets";
import type { Accounts, Statements } from "./records";
import type { SyncSchedules } from "./sync";

/** Starts the run that deletes a Connection in the background, and returns at once. */
export interface DeletionStarter {
  start(owner: CredentialsOwner): Promise<void>;
}

/**
 * Deletes the User's Connection: saves that it is deleting, so nothing of it changes and no sync
 * starts, deletes its schedule, and starts the run that deletes the rest. Deleting one that is
 * gone succeeds. Deleting it again, as after the run gave up, starts another run.
 */
export async function deleteConnection(
  deps: {
    connections: Connections;
    schedules: Pick<SyncSchedules, "unschedule">;
    deletions: DeletionStarter;
    now: () => Date;
  },
  owner: CredentialsOwner,
): Promise<Result<void, "syncing">> {
  const { userId, connectionId } = owner;
  const started = await deps.connections.startDeletion(
    userId,
    connectionId,
    deps.now(),
  );
  if (started === "busy") return err("syncing");
  if (started === "gone") return ok(undefined);
  try {
    await deps.schedules.unschedule(owner);
    await deps.deletions.start(owner);
  } catch (error) {
    // No run will end the deletion: the User sees it failed, and deletes it again.
    await deps.connections
      .failDeletion(userId, connectionId)
      .catch((failed: unknown) => {
        console.error("The failed deletion was not saved", failed);
      });
    throw error;
  }
  return ok(undefined);
}

/**
 * The run in the background: deletes everything under a Connection the User deleted, the
 * Connection last but its requests, so running it again after it stopped partway finishes it.
 * First it matches Offsets again without the Connection's Accounts, while every Statement they
 * could have touched is still there to say where (docs/adr/0014). A Connection the User has not
 * deleted stays as it is.
 */
export async function finishDeletion(
  deps: MatchDeps & {
    connections: Connections;
    schedules: Pick<SyncSchedules, "unschedule">;
    answers: Pick<ChallengeAnswers, "forget">;
    images: Pick<ChallengeImages, "remove">;
    accounts: Accounts;
    statements: Pick<Statements, "list">;
  },
  owner: CredentialsOwner,
): Promise<void> {
  const { userId, connectionId } = owner;
  const found = await deps.connections.find(userId, connectionId);
  if (found && !isDeleting(found)) return;
  const accounts = await deps.accounts.ofConnection(userId, connectionId);
  const cards = new Set(
    accounts.filter((a) => a.kind === "card").map((a) => a.id),
  );
  const banks = accounts.some((a) => a.kind === "bank");
  // A card's Offsets lie in its own Debit Windows; a bank's debit may have kept any Statement unmatched.
  const around = (await deps.statements.list(userId))
    .filter((s) => banks || cards.has(s.accountId))
    .map(debitWindow);
  if (around.length > 0) await matchOffsetsAround(deps, userId, around);
  await deps.answers.forget(owner);
  await deps.images.remove(owner);
  for (const account of accounts) {
    await deps.accounts.remove(userId, account.id);
  }
  await deps.connections.delete(userId, connectionId);
  // Again, last: a schedule repaired by a request that read the Connection before it was deleting.
  await deps.schedules.unschedule(owner);
}

/**
 * Saves that the run gave up deleting the Connection, for the User to delete it again, and tells
 * them. A failure to save it is only logged: the deletion still shows as failed once it stalls
 * (statusAt).
 */
export async function giveUpDeletion(
  deps: { connections: Connections; notifiers: readonly Notifier[] },
  owner: CredentialsOwner,
): Promise<void> {
  const { userId, connectionId } = owner;
  try {
    const before = await deps.connections.find(userId, connectionId);
    if (before?.status.kind !== "deleting") return;
    await deps.connections.failDeletion(userId, connectionId);
    const after = await deps.connections.find(userId, connectionId);
    if (after) {
      await notifyAll(
        deps.notifiers,
        notificationFor(before.status, after).notification,
      );
    }
  } catch (error) {
    console.error("Did not save that the deletion failed", error);
  }
}
