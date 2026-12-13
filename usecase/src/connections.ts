import type {
  Connection,
  ConnectionId,
  RequestId,
  UserId,
} from "@moneybackward/domain";
import type { SealedCredentials } from "./credentials";

/** Marks the one sync that may write a Connection's data until it ends or `expiresAt` passes. */
export type SyncLease = { token: string; expiresAt: Date };

/** Every User's Connections, each saved with its sealed Credentials. */
export interface Connections {
  find(userId: UserId, id: ConnectionId): Promise<Connection | undefined>;
  /** The Connection with the lease of the sync that took it last, until that sync ends. */
  findWithLease(
    userId: UserId,
    id: ConnectionId,
  ): Promise<{ connection: Connection; lease?: SyncLease } | undefined>;
  /** The User's Connections, in ID order, each as findWithLease finds it. */
  list(
    userId: UserId,
  ): Promise<{ connection: Connection; lease?: SyncLease }[]>;
  /**
   * The Connection an earlier send of the request added. A request is remembered for at least a
   * day, and forgotten once its Connection is deleted. "requestTaken" when the request ID was sent
   * for something else.
   */
  addedBy(
    userId: UserId,
    requestId: RequestId,
  ): Promise<Connection | "requestTaken" | undefined>;
  /**
   * Saves a new Connection together with its Credentials, and that the request `requestId` added
   * it: all or nothing. When an earlier send of the request added one, saves nothing and returns
   * that one, or "requestTaken", as addedBy finds it.
   */
  add(
    connection: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
  ): Promise<Connection | "requestTaken">;
  /**
   * Replaces the Connection's Credentials and saves its status and notifiedFailure, and that the
   * request `requestId` did it: all or nothing, and only while no sync holds an unexpired lease at
   * `now` and the status is still the one `before` had. Saves nothing when an earlier send of the request did it, or
   * "requestTaken" when the request ID was sent for something else.
   * Returns "deleting" before either once the User deleted the Connection.
   */
  replaceCredentials(
    before: Connection,
    after: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
    now: Date,
  ): Promise<
    "replaced" | "repeated" | "requestTaken" | "deleting" | "busy" | "gone"
  >;
  /** Saves the Connection's name and sync time, and nothing else, unless the User deleted it. */
  saveSettings(connection: Connection): Promise<"saved" | "deleting" | "gone">;
  /**
   * Saves that the User deleted the Connection (status deleting), from which no sync starts, and
   * drops the lease of any sync that let it expire. Returns "busy" while a sync holds an unexpired
   * lease at `now`. Starting it again, as for a deletion that failed, succeeds.
   */
  startDeletion(
    userId: UserId,
    id: ConnectionId,
    now: Date,
  ): Promise<"started" | "busy" | "gone">;
  /** Saves that the run deleting the Connection gave up (status deletionFailed). */
  failDeletion(userId: UserId, id: ConnectionId): Promise<void>;
  /**
   * Deletes the Connection with its Credentials, then the requests that added it or replaced its
   * Credentials. Deleting one that is gone deletes what is left of it.
   */
  delete(userId: UserId, id: ConnectionId): Promise<void>;
  /**
   * Takes the Connection's sync lease, unless another sync holds one that has not expired by
   * `now`. Returns the Connection, "busy" when another sync holds the lease, or undefined when
   * there is no Connection or the User deleted it.
   */
  startSync(
    userId: UserId,
    id: ConnectionId,
    lease: SyncLease,
    now: Date,
  ): Promise<Connection | "busy" | undefined>;
  /**
   * Saves the status the sync holding `token` is in while it runs, and nothing else. Saves nothing
   * and returns false when the Connection is gone or the lease is no longer that sync's.
   */
  saveSyncStatus(connection: Connection, token: string): Promise<boolean>;
  /**
   * Saves how the sync holding `token` ended, its status, lastSucceededAt and notifiedFailure and
   * nothing else, and releases the lease. Saves nothing and returns false when the Connection is gone or the lease is
   * no longer that sync's.
   */
  endSync(connection: Connection, token: string): Promise<boolean>;
}
