import type { Brand } from "./brand";
import { addDays, type CalendarDate, dayInJapan } from "./calendar-date";
import { type Challenge, isExpired } from "./challenge";
import { INSTITUTION_PROFILES, type Institution } from "./institution";
import { err, ok, type Result } from "./result";
import {
  isTimeOfDay,
  nextTimeOfDay,
  type SyncTime,
  syncTimeOfDay,
  type TimeOfDay,
} from "./sync-time";
import { isUlid } from "./ulid";
import type { UserId } from "./user";

/** A ULID the server mints when the Connection is added. */
export type ConnectionId = Brand<string, "ConnectionId">;

export const connectionId = (
  value: string,
): Result<ConnectionId, "invalidId"> =>
  isUlid(value) ? ok(value as ConnectionId) : err("invalidId");

export type Connection = {
  id: ConnectionId;
  userId: UserId;
  institution: Institution;
  name: string;
  /** Where the Connection stands now. */
  status: ConnectionStatus;
  lastSucceededAt: Date | undefined;
  syncTime: SyncTime;
  /**
   * The reason of the last failure the User was told of, so a failure that comes back after others
   * is not told again (docs/adr/0015). A success or new Credentials forget it.
   */
  notifiedFailure: SyncFailure | undefined;
};

/** Failures only the User can fix. Scheduled syncs stop until the User acts. */
export const PAUSE_REASONS = [
  "credentialsRejected",
  "consentRequired",
] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** Failures the next scheduled sync may get past on its own. */
export const FAILURE_REASONS = [
  "siteChanged",
  "institutionUnavailable",
  "challengeUnanswered",
  /** The Institution demanded an Unsupported Challenge; it may not demand it of the next sync. */
  "challengeUnsupported",
  /**
   * The sync failed in a way the Institution did not report, such as an error of MoneyBackward's
   * own or running out of time. Neither side can be blamed with certainty.
   */
  "internalError",
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export type SyncFailure = PauseReason | FailureReason;

const pauses = (failure: SyncFailure): failure is PauseReason =>
  (PAUSE_REASONS as readonly SyncFailure[]).includes(failure);

export type ConnectionStatus =
  /** Nothing needs the User, including before the first sync ends. */
  | { kind: "healthy" }
  /** A running sync waits on the User. It got past login, so nothing paused it. */
  | { kind: "awaitingChallenge"; challenge: Challenge }
  | { kind: "failing"; reason: FailureReason }
  | { kind: "paused"; reason: PauseReason }
  /**
   * The User deleted it, and a run in the background is deleting it and everything under it. No
   * sync starts and nothing of it changes until the Connection is gone.
   */
  | { kind: "deleting"; since: Date }
  /** The run gave up deleting it; deleting it again starts another. */
  | { kind: "deletionFailed" };

/** Whether the User deleted it: nothing of it may change but its deletion. */
export const isDeleting = ({ status }: Connection): boolean =>
  status.kind === "deleting" || status.kind === "deletionFailed";

/** The Connection the User deleted at `now`, until a run in the background deletes it. */
export const startDeletion = (
  connection: Connection,
  now: Date,
): Connection => ({
  ...connection,
  status: { kind: "deleting", since: now },
});

/**
 * Longer than a deletion can take: Lambda drops its event after an hour, and one run takes at most
 * 15 minutes (docs/adr/0010).
 */
export const DELETION_STALLS_AFTER_MS = 2 * 60 * 60 * 1000;

/**
 * Its status at `now` as the User sees it. A deletion still deleting after it can have ended has
 * stalled, as when the request died before it started the run: it shows as failed, so the User can
 * delete it again.
 */
export const statusAt = (
  { status }: Connection,
  now: Date,
): ConnectionStatus =>
  status.kind === "deleting" &&
  now.getTime() - status.since.getTime() > DELETION_STALLS_AFTER_MS
    ? { kind: "deletionFailed" }
    : status;

/** The longest name a Connection takes, in characters. */
export const CONNECTION_NAME_MAX_LENGTH = 50;

/** The name a User gave a Connection, trimmed; a blank one takes the Institution's name. */
export function connectionName(
  name: string,
  institution: Institution,
): Result<string, "nameTooLong"> {
  const trimmed = name.trim();
  if ([...trimmed].length > CONNECTION_NAME_MAX_LENGTH) {
    return err("nameTooLong");
  }
  return ok(trimmed || INSTITUTION_PROFILES[institution].name);
}

/** What the User may change of a Connection, besides its Credentials. */
export type ConnectionSettings = { name: string; syncTime: SyncTime };

/** The Connection with the User's settings; the name as connectionName takes it. */
export function changeSettings(
  connection: Connection,
  settings: ConnectionSettings,
): Result<Connection, "deleting" | "nameTooLong" | "invalidSyncTime"> {
  if (isDeleting(connection)) return err("deleting");
  const name = connectionName(settings.name, connection.institution);
  if (!name.ok) return name;
  const { syncTime } = settings;
  if (syncTime.kind === "chosen" && !isTimeOfDay(syncTime.at)) {
    return err("invalidSyncTime");
  }
  return ok({ ...connection, name: name.value, syncTime });
}

export function newConnection(
  id: ConnectionId,
  userId: UserId,
  institution: Institution,
  name: string,
): Connection {
  return {
    id,
    userId,
    institution,
    name,
    status: { kind: "healthy" },
    lastSucceededAt: undefined,
    syncTime: { kind: "automatic" },
    notifiedFailure: undefined,
  };
}

export function succeedSync(connection: Connection, at: Date): Connection {
  return {
    ...connection,
    status: { kind: "healthy" },
    lastSucceededAt: at,
    notifiedFailure: undefined,
  };
}

/** How many days before the end of the last read a later sync starts reading again (docs/adr/0019). */
const REREAD_DAYS = 31;

/**
 * The earliest usage date a sync of the Connection reads, short of how far back its Institution
 * keeps (docs/adr/0019). Undefined for its first sync, which reads all of that. A later sync reads
 * again the REREAD_DAYS before the day the last one succeeded, which it read up to, and back to
 * `oldestPendingOn`, the usage date of the oldest Transaction still pending in its Accounts.
 */
export function readFrom(
  { lastSucceededAt }: Pick<Connection, "lastSucceededAt">,
  oldestPendingOn: CalendarDate | undefined,
): CalendarDate | undefined {
  if (lastSucceededAt === undefined) return undefined;
  const overlap = addDays(dayInJapan(lastSucceededAt), -REREAD_DAYS);
  // `YYYY-MM-DD` sorts as text in date order.
  return oldestPendingOn !== undefined && oldestPendingOn < overlap
    ? oldestPendingOn
    : overlap;
}

/** A sync that got past login waits on the User; that lifts a pause too. */
export function raiseChallenge(
  connection: Connection,
  challenge: Challenge,
): Connection {
  return { ...connection, status: { kind: "awaitingChallenge", challenge } };
}

/** The User answered the Challenge, and the sync goes on: nothing needs them any more. */
export function passChallenge(connection: Connection): Connection {
  return { ...connection, status: { kind: "healthy" } };
}

export function failSync(
  connection: Connection,
  failure: SyncFailure,
): Connection {
  const { status } = connection;
  if (pauses(failure)) {
    return { ...connection, status: { kind: "paused", reason: failure } };
  }
  // A failure the User cannot fix says nothing about the one that paused it.
  if (status.kind === "paused") return connection;
  return { ...connection, status: { kind: "failing", reason: failure } };
}

/**
 * Lifts a pause; any other status stays as it is. The User acted, so a failure they were told of is
 * news again.
 */
export function updateCredentials(connection: Connection): Connection {
  return {
    ...connection,
    ...(connection.status.kind === "paused" && { status: { kind: "healthy" } }),
    notifiedFailure: undefined,
  };
}

/** The Challenge the User may answer now. The answer goes to the waiting sync, not into the Connection. */
export function answerableChallenge(
  connection: Connection,
  now: Date,
): Result<Challenge, "noChallenge" | "challengeExpired"> {
  const { status } = connection;
  if (status.kind !== "awaitingChallenge") return err("noChallenge");
  return isExpired(status.challenge, now)
    ? err("challengeExpired")
    : ok(status.challenge);
}

/** Whether the Connection's schedule should start a sync. */
export function isScheduled(connection: Connection): boolean {
  return connection.status.kind !== "paused" && !isDeleting(connection);
}

/** The time of day the Connection's schedule starts a sync, paused or not. */
export function dailySyncTime(connection: Connection): TimeOfDay {
  return syncTimeOfDay(connection.syncTime, connection.id);
}

/** When the Connection's schedule next starts a sync after `now`; undefined while it is paused. */
export function nextSyncAt(
  connection: Connection,
  now: Date,
): Date | undefined {
  return isScheduled(connection)
    ? nextTimeOfDay(dailySyncTime(connection), now)
    : undefined;
}

/**
 * Whether the User may start a sync now. Credentials the Institution rejected would be rejected
 * again, and repeated attempts can lock the login, so they must be updated first. A Connection
 * paused for consent may: the User consents at the Institution, and a sync that gets past login
 * resumes it.
 */
export function canSyncNow(
  connection: Connection,
): Result<Connection, "credentialsRejected" | "deleting"> {
  const { status } = connection;
  if (isDeleting(connection)) return err("deleting");
  return status.kind === "paused" && status.reason === "credentialsRejected"
    ? err("credentialsRejected")
    : ok(connection);
}
