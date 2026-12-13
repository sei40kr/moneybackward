import type { Result } from "./result";

/** One item an Institution's sign-in asks for. Every one is required. */
export type CredentialField = {
  /** The key its value is sent under. */
  readonly name: string;
  readonly label: string;
  /** Masked as it is typed, like a password. */
  readonly secret: boolean;
};

/** One way an Institution's sign-in identifies the User, and what it asks for. */
export type SignInMethod = {
  readonly id: string;
  readonly label: string;
  /** In the order to ask. */
  readonly credentialFields: readonly CredentialField[];
};

export type Institution = {
  readonly id: string;
  readonly name: string;
  /** As # and six hex digits. */
  readonly brandColor: string;
  /** In the order to offer; the first is the default. At least one. */
  readonly signInMethods: readonly SignInMethod[];
};

export type SyncFailure =
  | "credentialsRejected"
  | "consentRequired"
  | "siteChanged"
  | "institutionUnavailable"
  | "challengeUnanswered"
  | "challengeUnsupported"
  /** On MoneyBackward's side, or out of time. */
  | "internalError";

/** A step the Institution demands partway through a sync that only the User can answer. */
export type Challenge = {
  readonly id: string;
  /** What the Institution showed beside it, such as where it sent the code. */
  readonly hint: string | null;
  /** The end of the Answer Window: the sync stops waiting then. */
  readonly expiresAt: Date;
} & (
  | { readonly kind: "oneTimePassword" }
  /** `hint` is the question itself, in the Institution's own words. */
  | { readonly kind: "question"; readonly hint: string }
  /** `imageUrl` loads for a few minutes only; list the Connections again for a fresh one. */
  | { readonly kind: "captcha"; readonly imageUrl: string }
  /**
   * The User approves the sign-in in the Institution's app. `imageUrl` is the QR code to scan
   * with it, which may change as the sync renews it, as a "changed" the watch reports; null when
   * the app is notified instead.
   */
  | { readonly kind: "approval"; readonly imageUrl: string | null }
);

export type ConnectionStatus =
  /** Nothing needs the User, including before the first sync ends. */
  | { readonly kind: "healthy" }
  /** A running sync waits for the User to answer `challenge`. */
  | { readonly kind: "awaitingChallenge"; readonly challenge: Challenge }
  /** "failing": the next scheduled sync tries again. "paused": scheduled syncs stopped until the User acts. */
  | { readonly kind: "failing" | "paused"; readonly reason: SyncFailure }
  /**
   * "deleting": the User deleted it, and it goes once deleted in the background; nothing of it
   * changes meanwhile. "deletionFailed": that gave up; deleting it again tries once more.
   */
  | { readonly kind: "deleting" | "deletionFailed" };

export type Connection = {
  readonly id: string;
  /** The Institution's id. */
  readonly institution: string;
  readonly name: string;
  readonly status: ConnectionStatus;
  /** Null before the first successful sync. */
  readonly lastSucceededAt: Date | null;
  /** When its schedule next starts a sync; null while it is paused. */
  readonly nextSyncAt: Date | null;
  /**
   * A sync of it is running, including one waiting for a Challenge. One that syncNow starts counts
   * only once it begins, seconds later.
   */
  readonly syncing: boolean;
  /** The time of day, on Japan time, the User chose for its daily sync; null when automatic. */
  readonly syncTime: TimeOfDay | null;
};

/** A time of day on Japan time. */
export type TimeOfDay = { readonly hour: number; readonly minute: number };

/** What the User may change of a Connection besides its Credentials. */
export type ConnectionSettings = {
  readonly connectionId: string;
  /** Blank takes the Institution's name. */
  readonly name: string;
  /** Null makes it automatic. */
  readonly syncTime: TimeOfDay | null;
};

/** Refusals the form prevents; "failed" is anything else, and may be retried. */
export type ChangeSettingsError =
  | "connectionNotFound"
  /** The User deleted it. */
  | "deleting"
  | "nameTooLong"
  | "invalidSyncTime"
  | "failed";

/** "syncing": a sync of it is running; "failed" is anything else, and may be retried. */
export type DeleteConnectionError = "syncing" | "failed";

export type NewConnection = {
  /**
   * A UUID made once per submission: sending the same one again within a day adds nothing and
   * returns the Connection it added. It never becomes the Connection's id.
   */
  readonly requestId: string;
  readonly institution: string;
  /** Blank takes the Institution's name. */
  readonly name: string;
  /** The id of one of the Institution's Sign-in Methods. */
  readonly signInMethod: string;
  /** A value for each of that method's Credential Fields, by field name. */
  readonly credentials: Readonly<Record<string, string>>;
};

/** Refusals the form prevents; "failed" is anything else, and the same submission may be retried. */
export type AddConnectionError =
  | "institutionNotOffered"
  | "nameTooLong"
  | "unknownSignInMethod"
  | "missingCredential"
  | "unknownCredential"
  | "credentialTooLong"
  | "invalidRequestId"
  | "failed";

/** Why a sync was not started; "failed" is anything else, and the same request may be retried. */
export type SyncNowError =
  /** No such Connection is the User's. */
  | "connectionNotFound"
  | "syncing"
  /** Update the Credentials first. */
  | "credentialsRejected"
  /** The User deleted it. */
  | "deleting"
  | "failed";

/** New Credentials for a Connection, in place of its stored ones. */
export type CredentialsUpdate = {
  /**
   * A UUID made once per submission: sending the same one again within a day replaces nothing
   * more and starts no second sync.
   */
  readonly requestId: string;
  readonly connectionId: string;
  /** Replaces the stored one with the rest of the Credentials, whichever it was. */
  readonly signInMethod: string;
  /** A value for each of that method's Credential Fields, by field name. */
  readonly credentials: Readonly<Record<string, string>>;
};

/** Refusals the form prevents, but "syncing"; "failed" is anything else, and may be retried. */
export type UpdateCredentialsError =
  | "connectionNotFound"
  /** A sync of it is running; try again once it ends. */
  | "syncing"
  /** The User deleted it. */
  | "deleting"
  | "unknownSignInMethod"
  | "missingCredential"
  | "unknownCredential"
  | "credentialTooLong"
  | "invalidRequestId"
  | "failed";

/** Why an answer or a skip was refused; "failed" is anything else, and it may be retried. */
export type ChallengeError =
  /** No such Connection is the User's. */
  | "connectionNotFound"
  /** No sync of it waits for a Challenge. */
  | "noChallenge"
  | "challengeExpired"
  /** It was answered or skipped already. */
  | "challengeAnswered"
  | "failed";

/** An answer's own refusals, which the form prevents, join ChallengeError's. */
export type AnswerChallengeError =
  ChallengeError | "answerMissing" | "answerTooLong";

/**
 * What watching the User's Connections reports. "live": changes arrive from now on, and any
 * before may have been missed. "down": they stopped arriving, until the next "live". "changed":
 * one of them changed as a sync ran (a Challenge raised or answered, or the sync ended; not its
 * start); list them again for how.
 */
export type ConnectionsWatchEvent = "live" | "down" | "changed";

/** The signed-in User's Connections, and the Institutions they can add one for. */
export interface ConnectionsPort {
  institutions(): Promise<Result<Institution[], "failed">>;
  list(): Promise<Result<Connection[], "failed">>;
  add(
    connection: NewConnection,
  ): Promise<Result<Connection, AddConnectionError>>;
  /** Starts a sync of the Connection in the background. */
  syncNow(id: string): Promise<Result<Connection, SyncNowError>>;
  /**
   * Replaces the Connection's Credentials, which are never shown again. That resumes a Connection
   * paused for rejected Credentials, and starts a sync of it in the background.
   */
  updateCredentials(
    update: CredentialsUpdate,
  ): Promise<Result<Connection, UpdateCredentialsError>>;
  /** Renames the Connection and sets when it syncs daily. */
  changeSettings(
    settings: ConnectionSettings,
  ): Promise<Result<Connection, ChangeSettingsError>>;
  /**
   * Starts deleting the Connection: it is listed as deleting until its Credentials, Accounts,
   * Balances and Transactions are deleted in the background, then not at all. Deleting one that
   * is gone succeeds.
   */
  remove(id: string): Promise<Result<void, DeleteConnectionError>>;
  /** Hands the answer to the sync waiting on the Connection's Challenge, which goes on with it. */
  answerChallenge(
    id: string,
    answer: string,
  ): Promise<Result<Connection, AnswerChallengeError>>;
  /** Tells the sync waiting on the Connection's approval that the User approved it in the app. */
  approveChallenge(id: string): Promise<Result<Connection, ChallengeError>>;
  /** Ends the sync waiting on the Connection's Challenge; the next scheduled one asks again. */
  skipChallenge(id: string): Promise<Result<Connection, ChallengeError>>;
  /** Reports to `listener` until the returned function is called. */
  watch(listener: (event: ConnectionsWatchEvent) => void): () => void;
}
