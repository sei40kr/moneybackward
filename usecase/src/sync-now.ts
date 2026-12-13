import {
  type Connection,
  canSyncNow,
  dailySyncTime,
  err,
  ok,
  type Result,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { CredentialsOwner } from "./credentials";
import type { SyncSchedules, SyncStarter } from "./sync";

export type SyncNowError =
  /** No such Connection is the User's. */
  | "connectionNotFound"
  /** A sync of it is running; it ends with what the User wants. */
  | "syncing"
  | "credentialsRejected"
  /** The User deleted it. */
  | "deleting";

/** Starts a manual sync of the User's Connection in the background. Returns the Connection as it stands. */
export async function syncNow(
  deps: {
    connections: Connections;
    syncs: SyncStarter;
    schedules: SyncSchedules;
    now: () => Date;
  },
  owner: CredentialsOwner,
): Promise<Result<Connection, SyncNowError>> {
  const found = await deps.connections.findWithLease(
    owner.userId,
    owner.connectionId,
  );
  if (!found) return err("connectionNotFound");
  // Taken by a sync that has not ended; one that died lets go when the lease expires.
  if (found.lease && found.lease.expiresAt > deps.now()) return err("syncing");
  const allowed = canSyncNow(found.connection);
  if (!allowed.ok) return allowed;
  await deps.syncs.start(owner);
  // Repairs the schedule of a Connection saved without one: by an add that failed to schedule it,
  // or before Connections had schedules. The sync has started, so a failure here only logs.
  await deps.schedules
    .schedule(owner, dailySyncTime(found.connection))
    .catch((error: unknown) => {
      console.error("The Connection was not scheduled", error);
    });
  return ok(found.connection);
}
