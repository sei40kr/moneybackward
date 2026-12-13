import type { Challenge } from "./challenge";
import type { Connection, ConnectionStatus, SyncFailure } from "./connection";

/** What the User hears of a Connection without opening the app (docs/adr/0015). */
export type Notification = {
  connection: Pick<Connection, "id" | "userId" | "name" | "institution">;
  about:
    | { kind: "challenge"; challenge: Challenge }
    | { kind: "syncFailed"; reason: SyncFailure }
    | { kind: "deletionFailed" };
};

/**
 * Whether a sync that ended so needs the User. The ones that do not may pass on the next scheduled
 * sync, and a Challenge skipped or left unanswered was notified when it was raised.
 */
const FAILURE_NOTIFIES: Record<SyncFailure, boolean> = {
  credentialsRejected: true,
  consentRequired: true,
  siteChanged: true,
  institutionUnavailable: false,
  challengeUnanswered: false,
  challengeUnsupported: true,
  internalError: false,
};

/**
 * What the User must hear of the Connection's move from `before` to its status now, if anything,
 * and the Connection to save, which remembers a failure they were told of. A failure is told once
 * until a sync succeeds or the User replaces the Credentials, whatever failures come between; each
 * Challenge raised is told, and a deletion when it fails.
 */
export function notificationFor(
  before: ConnectionStatus,
  after: Connection,
): { connection: Connection; notification: Notification | undefined } {
  const { status } = after;
  const tell = (about: Notification["about"], connection = after) => {
    const { id, userId, name, institution } = after;
    return {
      connection,
      notification: { connection: { id, userId, name, institution }, about },
    };
  };
  switch (status.kind) {
    case "awaitingChallenge":
      return before.kind === "awaitingChallenge" &&
        before.challenge.id === status.challenge.id
        ? { connection: after, notification: undefined }
        : tell({ kind: "challenge", challenge: status.challenge });
    case "paused":
    case "failing":
      return FAILURE_NOTIFIES[status.reason] &&
        status.reason !== after.notifiedFailure
        ? tell(
            { kind: "syncFailed", reason: status.reason },
            { ...after, notifiedFailure: status.reason },
          )
        : { connection: after, notification: undefined };
    case "deletionFailed":
      return before.kind === "deletionFailed"
        ? { connection: after, notification: undefined }
        : tell({ kind: "deletionFailed" });
    case "healthy":
    case "deleting":
      return { connection: after, notification: undefined };
  }
}
