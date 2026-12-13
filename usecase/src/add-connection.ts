import {
  type Connection,
  type ConnectionId,
  type CredentialsError,
  connectionName,
  credentials,
  dailySyncTime,
  err,
  type Institution,
  newConnection,
  ok,
  type RequestId,
  type Result,
  type UserId,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { CredentialsSealer } from "./credentials";
import type { SyncSchedules, SyncStarter } from "./sync";

export type AddConnectionInput = {
  userId: UserId;
  /** Chosen by the client once per request, so sending the request again adds nothing. */
  requestId: RequestId;
  institution: string;
  /** Blank takes the Institution's name. */
  name: string;
  /** The id of one of the Institution's Sign-in Methods. */
  signInMethod: string;
  /** A value for each of that method's Credential Fields, by name. */
  credentials: Readonly<Record<string, string>>;
};

export type AddConnectionError =
  | "institutionNotOffered"
  | "nameTooLong"
  /** The request ID was sent for something else. */
  | "invalidRequestId"
  | CredentialsError;

export async function addConnection(
  deps: {
    connections: Connections;
    sealer: CredentialsSealer;
    syncs: SyncStarter;
    schedules: SyncSchedules;
    /** The Institutions this deploy offers. */
    offered: ReadonlySet<Institution>;
    newConnectionId: () => ConnectionId;
  },
  input: AddConnectionInput,
): Promise<Result<Connection, AddConnectionError>> {
  const institution = [...deps.offered].find((i) => i === input.institution);
  if (!institution) return err("institutionNotOffered");
  const name = connectionName(input.name, institution);
  if (!name.ok) return name;
  const checked = credentials(
    institution,
    input.signInMethod,
    input.credentials,
  );
  if (!checked.ok) return checked;

  const { userId, requestId } = input;
  const addNew = async () => {
    const connection = newConnection(
      deps.newConnectionId(),
      userId,
      institution,
      name.value,
    );
    const owner = { userId, connectionId: connection.id };
    const sealed = await deps.sealer.seal(checked.value, owner);
    const added = await deps.connections.add(connection, sealed, requestId);
    // Only the send that saved it starts the first sync, so a resend never runs a second one. A
    // sync that fails to start leaves the Connection unsynced until its schedule syncs it.
    if (added !== "requestTaken" && added.id === connection.id) {
      await deps.syncs.start(owner).catch((error: unknown) => {
        console.error("The first sync did not start", error);
      });
    }
    return added;
  };
  // A resend seals nothing: the Credentials were saved with the Connection.
  const added =
    (await deps.connections.addedBy(userId, requestId)) ?? (await addNew());
  if (added === "requestTaken") return err("invalidRequestId");
  // A failure here fails the request with the Connection saved: it syncs only when the User asks
  // until the request is sent again, which repairs the schedule.
  await deps.schedules.schedule(
    { userId, connectionId: added.id },
    dailySyncTime(added),
  );
  return ok(added);
}
