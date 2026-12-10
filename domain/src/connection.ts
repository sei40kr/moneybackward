import type { Brand } from "./brand";
import {
  type Challenge,
  type ChallengePrompt,
  isExpired,
  newChallenge,
} from "./challenge";
import { INSTITUTION_PROFILES, type Institution } from "./institution";
import { err, ok, type Result } from "./result";
import type { UserId } from "./user";

export type ConnectionId = Brand<string, "ConnectionId">;

export type Connection = {
  id: ConnectionId;
  userId: UserId;
  institution: Institution;
  name: string;
  /** Where the Connection stands now. */
  status: ConnectionStatus;
  lastSucceededAt: Date | undefined;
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
  | { kind: "paused"; reason: PauseReason };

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
  };
}

export function succeedSync(connection: Connection, at: Date): Connection {
  return { ...connection, status: { kind: "healthy" }, lastSucceededAt: at };
}

export function raiseChallenge(
  connection: Connection,
  prompt: ChallengePrompt,
  now: Date,
): Connection {
  return {
    ...connection,
    status: {
      kind: "awaitingChallenge",
      challenge: newChallenge(prompt, now),
    },
  };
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

/** Lifts a pause; any other status stays as it is. */
export function updateCredentials(connection: Connection): Connection {
  return connection.status.kind === "paused"
    ? { ...connection, status: { kind: "healthy" } }
    : connection;
}

/** The Challenge the User may answer now. The answer goes to the waiting sync, not into the Connection. */
export function answerableChallenge(
  connection: Connection,
  now: Date,
): Result<Challenge, "noChallenge" | "expired"> {
  const { status } = connection;
  if (status.kind !== "awaitingChallenge") return err("noChallenge");
  return isExpired(status.challenge, now)
    ? err("expired")
    : ok(status.challenge);
}

/** Whether the Connection's schedule should start a sync. A manual sync is always allowed. */
export function isScheduled(connection: Connection): boolean {
  return connection.status.kind !== "paused";
}
