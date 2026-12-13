import {
  type Connection,
  type CredentialsError,
  credentials,
  dailySyncTime,
  err,
  isDeleting,
  ok,
  type RequestId,
  type Result,
  updateCredentials as resume,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { CredentialsOwner, CredentialsSealer } from "./credentials";
import type { SyncSchedules, SyncStarter } from "./sync";

export type UpdateCredentialsError =
  /** No such Connection is the User's. */
  | "connectionNotFound"
  /** A sync of it is running, or just ended; it would sign in with the old Credentials. */
  | "syncing"
  /** The request ID was sent for something else. */
  | "invalidRequestId"
  /** The User deleted it. */
  | "deleting"
  | CredentialsError;

/**
 * Replaces the Connection's Credentials with ones the User gives anew, sealed as the first were.
 * That resumes a paused Connection, and the sync it starts at once tries them. Sending the request
 * again replaces nothing and starts no second sync.
 */
export async function updateCredentials(
  deps: {
    connections: Connections;
    sealer: CredentialsSealer;
    syncs: SyncStarter;
    schedules: SyncSchedules;
    now: () => Date;
  },
  owner: CredentialsOwner,
  input: {
    /** Chosen by the client once per request. */
    requestId: RequestId;
    /** Replaces the stored one with the rest of the Credentials, whichever it was. */
    signInMethod: string;
    credentials: Readonly<Record<string, string>>;
  },
): Promise<Result<Connection, UpdateCredentialsError>> {
  const before = await deps.connections.find(owner.userId, owner.connectionId);
  if (!before) return err("connectionNotFound");
  if (isDeleting(before)) return err("deleting");
  const checked = credentials(
    before.institution,
    input.signInMethod,
    input.credentials,
  );
  if (!checked.ok) return checked;

  const after = resume(before);
  const sealed = await deps.sealer.seal(checked.value, owner);
  const saved = await deps.connections.replaceCredentials(
    before,
    after,
    sealed,
    input.requestId,
    deps.now(),
  );
  if (saved === "gone") return err("connectionNotFound");
  if (saved === "busy") return err("syncing");
  if (saved === "requestTaken") return err("invalidRequestId");
  // Repairs no schedule: the deletion has deleted it.
  if (saved === "deleting") return err("deleting");
  if (saved === "replaced") {
    // A sync that fails to start leaves the new Credentials to the schedule's next sync.
    await deps.syncs.start(owner).catch((error: unknown) => {
      console.error("The sync after new Credentials did not start", error);
    });
  }
  // Repairs a missing schedule, as syncNow does; the Credentials are saved, so a failure only logs.
  await deps.schedules
    .schedule(owner, dailySyncTime(after))
    .catch((error: unknown) => {
      console.error("The Connection was not scheduled", error);
    });
  return ok(saved === "replaced" ? after : before);
}
