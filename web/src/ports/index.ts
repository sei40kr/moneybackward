import type { AccountsPort } from "./accounts";
import type { AuthPort } from "./auth";
import type { ConnectionsPort } from "./connections";
import type { NotificationsPort } from "./notifications";
import type { SessionsPort } from "./sessions";

export type {
  Account,
  AccountKind,
  AccountsPort,
  Offset,
  Period,
  Revision,
  Transaction,
  TransactionStatus,
} from "./accounts";
export type {
  AuthPort,
  ChangeEmailError,
  ChangePasswordError,
  ConfirmEmailError,
  PasswordSet,
  RequestPasswordResetError,
  ResetPasswordError,
  SignedIn,
  SetNewPasswordError,
  SignInError,
  SignInOutcome,
} from "./auth";
export type {
  AddConnectionError,
  AnswerChallengeError,
  Challenge,
  ChallengeError,
  ChangeSettingsError,
  ConnectionSettings,
  DeleteConnectionError,
  TimeOfDay,
  Connection,
  ConnectionStatus,
  ConnectionsPort,
  ConnectionsWatchEvent,
  CredentialField,
  SignInMethod,
  CredentialsUpdate,
  Institution,
  NewConnection,
  SyncFailure,
  SyncNowError,
  UpdateCredentialsError,
} from "./connections";
export type { NotificationsPort, ThisDevice } from "./notifications";
export { err, ok, type Result } from "./result";
export type { OpenSession, SessionsPort } from "./sessions";

/** Everything the screens need from outside the browser. */
export type Ports = {
  readonly auth: AuthPort;
  readonly connections: ConnectionsPort;
  readonly accounts: AccountsPort;
  readonly sessions: SessionsPort;
  readonly notifications: NotificationsPort;
  /** A User to sign in as in one click; only the in-memory ports have one. */
  readonly demoUser?: { readonly email: string; readonly password: string };
};
