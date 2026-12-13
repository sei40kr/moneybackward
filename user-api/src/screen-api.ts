import {
  accountId,
  type Challenge,
  type Connection,
  connectionId,
  INSTITUTION_PROFILES,
  nextSyncAt,
  statusAt,
  requestId,
  showsImage,
  type Transaction,
  transactionId,
  type Session,
  type SessionId,
  type UserId,
} from "@moneybackward/domain";
import {
  addConnection,
  answerChallenge,
  approveChallenge,
  changeConnectionSettings,
  deleteConnection,
  type ChallengeImages,
  type CredentialsOwner,
  findTransaction,
  type NotificationSettings,
  type PushSubscriptions,
  subscribePush,
  listSessions,
  logOutOtherSessions,
  logOutSession,
  type PasswordChanges,
  reportPasswordChanged,
  skipChallenge,
  syncNow,
  updateCredentials,
  type UserSessions,
} from "@moneybackward/usecase";
import type { AppSyncResolverEvent } from "aws-lambda";
import type * as gql from "./generated/graphql";

export type ScreenApiDeps = Parameters<typeof addConnection>[0] &
  Parameters<typeof syncNow>[0] &
  Parameters<typeof answerChallenge>[0] &
  Parameters<typeof updateCredentials>[0] &
  Parameters<typeof findTransaction>[0] &
  Parameters<typeof changeConnectionSettings>[0] &
  Parameters<typeof deleteConnection>[0] & {
    images: Pick<ChallengeImages, "url">;
    sessions: UserSessions;
    passwords: PasswordChanges;
    pushSubscriptions: PushSubscriptions;
    notificationSettings: NotificationSettings;
    /** The VAPID public key browsers subscribe with (docs/adr/0016). */
    pushPublicKey: string;
  };

/** A request the screen should have prevented. Its message is the code the screen is given. */
class Refusal extends Error {}

/**
 * The Screen API fields AppSync resolves with this Lambda. A Refusal reaches the screen as its code
 * alone; any other error as internalError, so no resource name, ARN or input ever does.
 */
export async function resolveScreenApi(
  event: AppSyncResolverEvent<Record<string, unknown>>,
  deps: ScreenApiDeps,
): Promise<unknown> {
  try {
    return await resolve(event, deps);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    console.error(error);
    throw new Error("internalError");
  }
}

async function resolve(
  event: AppSyncResolverEvent<Record<string, unknown>>,
  deps: ScreenApiDeps,
): Promise<unknown> {
  const { identity } = event;
  if (!identity || !("sub" in identity)) throw new Error("Not signed in");
  const userId = identity.sub as UserId;
  // Cognito's `sid`, in every token of a sign-in it tracks a Session for.
  const sessionId = () => {
    const { sid } =
      (identity as { claims?: Record<string, unknown> }).claims ?? {};
    return typeof sid === "string" ? (sid as SessionId) : undefined;
  };
  const sessions = async () => {
    const current = sessionId();
    return (await listSessions(deps, userId)).map((session) =>
      sessionToGraphql(session, current),
    );
  };
  const notificationSettings = async (): Promise<gql.NotificationSettings> => ({
    email: await deps.notificationSettings.emailOn(userId),
    pushPublicKey: deps.pushPublicKey,
  });
  const now = deps.now();
  const toGraphql = (connection: Connection, syncing: boolean) =>
    connectionToGraphql(connection, deps, now, syncing);
  /** The caller's Connection the arguments name. */
  const owner = () =>
    ownerOf(userId, (event.arguments as { connectionId: string }).connectionId);

  switch (event.info.fieldName) {
    case "institutions":
      return [...deps.offered].map((id): gql.Institution => {
        const { name, brandColor, signInMethods } = INSTITUTION_PROFILES[id];
        return {
          id,
          name,
          brandColor,
          signInMethods: signInMethods.map((method) => ({
            ...method,
            credentialFields: [...method.credentialFields],
          })),
        };
      });
    case "connections":
      return Promise.all(
        (await deps.connections.list(userId)).map(({ connection, lease }) =>
          toGraphql(connection, !!lease && lease.expiresAt > now),
        ),
      );
    case "addConnection": {
      const { input } = event.arguments as gql.MutationAddConnectionArgs;
      const request = requestId(input.requestId);
      if (!request.ok) throw new Refusal("invalidRequestId");
      const result = await addConnection(deps, {
        userId,
        requestId: request.value,
        institution: input.institution,
        name: input.name,
        signInMethod: input.signInMethod,
        credentials: Object.fromEntries(
          input.credentials.map(({ name, value }) => [name, value]),
        ),
      });
      if (!result.ok) throw new Refusal(result.error);
      // The first sync it starts holds the Connection only once it begins.
      return toGraphql(result.value, false);
    }
    case "transaction": {
      const args = event.arguments as gql.QueryTransactionArgs;
      const ids = {
        connectionId: connectionId(args.connectionId),
        accountId: accountId(args.accountId),
        transactionId: transactionId(args.id),
      };
      // No Transaction is under an ID the server would not mint.
      if (!ids.connectionId.ok || !ids.accountId.ok || !ids.transactionId.ok) {
        return null;
      }
      const found = await findTransaction(deps, userId, {
        connectionId: ids.connectionId.value,
        accountId: ids.accountId.value,
        transactionId: ids.transactionId.value,
      });
      return found ? transactionToGraphql(found) : null;
    }
    case "syncNow": {
      const result = await syncNow(deps, owner());
      if (!result.ok) throw new Refusal(result.error);
      // No sync held it, or it would have been refused; the one started holds it once it begins.
      return toGraphql(result.value, false);
    }
    case "updateCredentials": {
      const { input } = event.arguments as gql.MutationUpdateCredentialsArgs;
      const request = requestId(input.requestId);
      if (!request.ok) throw new Refusal("invalidRequestId");
      const result = await updateCredentials(
        deps,
        ownerOf(userId, input.connectionId),
        {
          requestId: request.value,
          signInMethod: input.signInMethod,
          credentials: Object.fromEntries(
            input.credentials.map(({ name, value }) => [name, value]),
          ),
        },
      );
      if (!result.ok) throw new Refusal(result.error);
      // No sync held it, or it would have been refused; the one started holds it once it begins.
      return toGraphql(result.value, false);
    }
    case "changeConnectionSettings": {
      const { input } =
        event.arguments as gql.MutationChangeConnectionSettingsArgs;
      const result = await changeConnectionSettings(
        deps,
        ownerOf(userId, input.connectionId),
        {
          name: input.name,
          syncTime: input.syncTime
            ? { kind: "chosen", at: input.syncTime }
            : { kind: "automatic" },
        },
      );
      if (!result.ok) throw new Refusal(result.error);
      const found = await deps.connections.findWithLease(
        userId,
        result.value.id,
      );
      return toGraphql(
        result.value,
        !!found?.lease && found.lease.expiresAt > now,
      );
    }
    case "deleteConnection": {
      const { connectionId: id } =
        event.arguments as gql.MutationDeleteConnectionArgs;
      // An ID the server would not mint names nothing to delete.
      if (!connectionId(id).ok) return id;
      const result = await deleteConnection(deps, ownerOf(userId, id));
      if (!result.ok) throw new Refusal(result.error);
      return id;
    }
    case "answerChallenge": {
      const { answer } = event.arguments as gql.MutationAnswerChallengeArgs;
      const result = await answerChallenge(deps, owner(), answer);
      if (!result.ok) throw new Refusal(result.error);
      // An open Challenge is one a sync waits on: its lease outlives the Challenge.
      return toGraphql(result.value, true);
    }
    case "approveChallenge": {
      const result = await approveChallenge(deps, owner());
      if (!result.ok) throw new Refusal(result.error);
      return toGraphql(result.value, true);
    }
    case "skipChallenge": {
      const result = await skipChallenge(deps, owner());
      if (!result.ok) throw new Refusal(result.error);
      return toGraphql(result.value, true);
    }
    case "sessions":
      return sessions();
    case "passwordChangedAt":
      return (
        (await deps.passwords.lastChangedAt(userId))?.toISOString() ?? null
      );
    case "logOutSession": {
      const { id } = event.arguments as gql.MutationLogOutSessionArgs;
      const result = await logOutSession(
        deps,
        userId,
        id as SessionId,
        sessionId(),
      );
      if (!result.ok) throw new Refusal(result.error);
      return sessions();
    }
    case "logOutOtherSessions": {
      const result = await logOutOtherSessions(deps, userId, sessionId());
      if (!result.ok) throw new Refusal(result.error);
      return sessions();
    }
    case "passwordChanged": {
      const result = await reportPasswordChanged(deps, userId, sessionId());
      if (!result.ok) throw new Refusal(result.error);
      return result.value.toISOString();
    }
    case "notificationSettings":
      return notificationSettings();
    case "setEmailNotifications": {
      const { enabled } =
        event.arguments as gql.MutationSetEmailNotificationsArgs;
      await deps.notificationSettings.setEmail(userId, enabled);
      return notificationSettings();
    }
    case "subscribePush": {
      const { input } = event.arguments as gql.MutationSubscribePushArgs;
      const result = await subscribePush(deps, userId, input);
      if (!result.ok) throw new Refusal(result.error);
      return true;
    }
    case "unsubscribePush": {
      const { endpoint } = event.arguments as gql.MutationUnsubscribePushArgs;
      await deps.pushSubscriptions.remove(userId, endpoint);
      return true;
    }
    default:
      throw new Error(
        `No resolver for ${event.info.parentTypeName}.${event.info.fieldName}`,
      );
  }
}

const sessionToGraphql = (
  session: Session,
  current: SessionId | undefined,
): gql.Session => ({
  id: session.id,
  device: session.device ?? null,
  country: session.country ?? null,
  lastUsedAt: session.lastUsedAt.toISOString(),
  current: session.id === current,
});

/** The caller's Connection with the ID. No Connection has an ID the server would not mint. */
function ownerOf(userId: UserId, id: string): CredentialsOwner {
  const parsed = connectionId(id);
  if (!parsed.ok) throw new Refusal("connectionNotFound");
  return { userId, connectionId: parsed.value };
}

async function connectionToGraphql(
  connection: Connection,
  deps: Pick<ScreenApiDeps, "images">,
  now: Date,
  syncing: boolean,
): Promise<gql.Connection> {
  const { lastSucceededAt } = connection;
  const status = statusAt(connection, now);
  const owner = { userId: connection.userId, connectionId: connection.id };
  return {
    id: connection.id,
    institution: connection.institution,
    name: connection.name,
    status: {
      kind: status.kind,
      reason: "reason" in status ? status.reason : null,
    },
    lastSucceededAt: lastSucceededAt?.toISOString() ?? null,
    nextSyncAt: nextSyncAt(connection, now)?.toISOString() ?? null,
    syncing,
    challenge:
      status.kind === "awaitingChallenge"
        ? await challengeToGraphql(status.challenge, owner, deps)
        : null,
    syncTime:
      connection.syncTime.kind === "chosen" ? connection.syncTime.at : null,
  };
}

async function challengeToGraphql(
  challenge: Challenge,
  owner: CredentialsOwner,
  deps: Pick<ScreenApiDeps, "images">,
): Promise<gql.Challenge> {
  const { id, kind, hint, expiresAt } = challenge;
  return {
    id,
    kind,
    hint: hint ?? null,
    expiresAt: expiresAt.toISOString(),
    imageUrl: showsImage(challenge)
      ? await deps.images.url(owner, challenge)
      : null,
  };
}

function transactionToGraphql(transaction: Transaction): gql.Transaction {
  const { status, revisions } = transaction;
  const [current] = revisions;
  return {
    id: transaction.id,
    status: {
      kind: status.kind,
      postedOn: status.kind === "posted" ? (status.postedOn ?? null) : null,
    },
    amount: current.amount,
    usedOn: current.usedOn,
    description: current.description,
    revisions: revisions.map((revision) => ({
      ...revision,
      recordedAt: revision.recordedAt.toISOString(),
    })),
    offset: transaction.offset ?? null,
  };
}
