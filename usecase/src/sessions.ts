import {
  err,
  ok,
  type Result,
  type Session,
  type SessionId,
  type UserId,
} from "@moneybackward/domain";

/** The Sessions Users hold on their devices, which Cognito keeps. */
export interface UserSessions {
  /** Every Session the User holds, in no particular order. */
  list(user: UserId): Promise<Session[]>;
  /**
   * Logs the Session out: its refresh token and access tokens stop working. False when the User
   * holds no Session with the ID.
   */
  revoke(user: UserId, id: SessionId): Promise<boolean>;
  /** Logs out every Session of the User, along with any sign-in Cognito holds no Session for. */
  signOutEverywhere(user: UserId): Promise<void>;
}

/** When each User last changed their password. Cognito keeps no such date. */
export interface PasswordChanges {
  lastChangedAt(userId: UserId): Promise<Date | undefined>;
  record(userId: UserId, at: Date): Promise<void>;
}

type SessionDeps = { sessions: UserSessions };

/** The User's Sessions, the one used last first. */
export async function listSessions(
  deps: SessionDeps,
  userId: UserId,
): Promise<Session[]> {
  return (await deps.sessions.list(userId)).sort(
    (a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime(),
  );
}

/** The caller's own Session was logged out, though AppSync still accepts its token. */
export type SessionLoggedOut = "sessionLoggedOut";

/**
 * The User's Sessions, unless the caller's own, `current`, is no longer among them. A sign-in that
 * holds no Session, from before Cognito tracked them, passes until its next refresh gives it one.
 */
async function callerSessions(
  deps: SessionDeps,
  userId: UserId,
  current: SessionId | undefined,
): Promise<Result<Session[], SessionLoggedOut>> {
  const sessions = await deps.sessions.list(userId);
  return current && !sessions.some((s) => s.id === current)
    ? err("sessionLoggedOut")
    : ok(sessions);
}

/**
 * Logs out the User's Session `id`. One the User does not hold, gone already or never theirs, is
 * left as it is: logging it out has nothing left to do.
 */
export async function logOutSession(
  deps: SessionDeps,
  userId: UserId,
  id: SessionId,
  current: SessionId | undefined,
): Promise<Result<void, SessionLoggedOut>> {
  const sessions = await callerSessions(deps, userId, current);
  if (!sessions.ok) return sessions;
  if (sessions.value.some((s) => s.id === id)) {
    await deps.sessions.revoke(userId, id);
  }
  return ok(undefined);
}

/** Logs out every Session of the User but `current`, or every one when it is undefined. */
export async function logOutOtherSessions(
  deps: SessionDeps,
  userId: UserId,
  current: SessionId | undefined,
): Promise<Result<void, SessionLoggedOut>> {
  const sessions = await callerSessions(deps, userId, current);
  if (!sessions.ok) return sessions;
  for (const { id } of sessions.value) {
    if (id !== current) await deps.sessions.revoke(userId, id);
  }
  return ok(undefined);
}

/** Records that the User's password changed now, and returns the time recorded. */
export async function passwordChanged(
  deps: { passwords: PasswordChanges; now: () => Date },
  userId: UserId,
): Promise<Date> {
  const at = deps.now();
  await deps.passwords.record(userId, at);
  return at;
}

/** passwordChanged, as the User reports it from a Session that must not have been logged out. */
export async function reportPasswordChanged(
  deps: SessionDeps & { passwords: PasswordChanges; now: () => Date },
  userId: UserId,
  current: SessionId | undefined,
): Promise<Result<Date, SessionLoggedOut>> {
  const sessions = await callerSessions(deps, userId, current);
  return sessions.ok ? ok(await passwordChanged(deps, userId)) : sessions;
}
