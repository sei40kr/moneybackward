import type {
  AddConnectionInput,
  UpdateCredentialsInput,
  Connection as ApiConnection,
  Mutation,
  Query,
  Subscription,
} from "../../generated/graphql";
import {
  type AddConnectionError,
  type AnswerChallengeError,
  type Challenge,
  type ChallengeError,
  type ChangeSettingsError,
  type Connection,
  type ConnectionStatus,
  type ConnectionsPort,
  err,
  type SyncNowError,
  type UpdateCredentialsError,
} from "../../ports";
import type { Call } from "./call";
import type { Subscribe } from "./realtime";

const CONNECTION =
  "id institution name status { kind reason } lastSucceededAt nextSyncAt syncing syncTime { hour minute } challenge { id kind hint expiresAt imageUrl }";

// The messages user-api's refusals carry; any other is reported as "failed".
const REFUSALS: readonly string[] = [
  "institutionNotOffered",
  "nameTooLong",
  "unknownSignInMethod",
  "missingCredential",
  "unknownCredential",
  "credentialTooLong",
  "invalidRequestId",
] satisfies AddConnectionError[];

const isRefusal = (message: string): message is AddConnectionError =>
  REFUSALS.includes(message);

const SYNC_REFUSALS: readonly string[] = [
  "connectionNotFound",
  "syncing",
  "credentialsRejected",
  "deleting",
] satisfies SyncNowError[];

const isSyncRefusal = (message: string): message is SyncNowError =>
  SYNC_REFUSALS.includes(message);

const UPDATE_REFUSALS: readonly string[] = [
  "connectionNotFound",
  "syncing",
  "deleting",
  "unknownSignInMethod",
  "missingCredential",
  "unknownCredential",
  "credentialTooLong",
  "invalidRequestId",
] satisfies UpdateCredentialsError[];

const isUpdateRefusal = (message: string): message is UpdateCredentialsError =>
  UPDATE_REFUSALS.includes(message);

const SETTINGS_REFUSALS: readonly string[] = [
  "connectionNotFound",
  "deleting",
  "nameTooLong",
  "invalidSyncTime",
] satisfies ChangeSettingsError[];

const isSettingsRefusal = (message: string): message is ChangeSettingsError =>
  SETTINGS_REFUSALS.includes(message);

const CHALLENGE_REFUSALS = [
  "connectionNotFound",
  "noChallenge",
  "challengeExpired",
  "challengeAnswered",
] satisfies ChallengeError[];

const isChallengeRefusal = (message: string): message is ChallengeError =>
  (CHALLENGE_REFUSALS as readonly string[]).includes(message);

const ANSWER_REFUSALS: readonly string[] = [
  ...CHALLENGE_REFUSALS,
  "answerMissing",
  "answerTooLong",
] satisfies AnswerChallengeError[];

const isAnswerRefusal = (message: string): message is AnswerChallengeError =>
  ANSWER_REFUSALS.includes(message);

const credentialInputs = (credentials: Readonly<Record<string, string>>) =>
  Object.entries(credentials).map(([name, value]) => ({ name, value }));

function challenge(c: NonNullable<ApiConnection["challenge"]>): Challenge {
  const common = {
    id: c.id,
    hint: c.hint ?? null,
    expiresAt: new Date(c.expiresAt),
  };
  if (c.kind === "oneTimePassword") return { ...common, kind: c.kind };
  if (c.kind === "question") {
    if (!c.hint) throw new Error("A question without the question");
    return { ...common, kind: c.kind, hint: c.hint };
  }
  if (c.kind === "approval") {
    return { ...common, kind: c.kind, imageUrl: c.imageUrl ?? null };
  }
  if (!c.imageUrl) throw new Error("A CAPTCHA without an image");
  return { ...common, kind: c.kind, imageUrl: c.imageUrl };
}

function status(c: ApiConnection): ConnectionStatus {
  const { kind, reason } = c.status;
  if (kind === "awaitingChallenge") {
    if (!c.challenge) throw new Error("Awaiting a Challenge without one");
    return { kind, challenge: challenge(c.challenge) };
  }
  if (kind === "failing" || kind === "paused") {
    if (!reason) throw new Error(`A ${kind} Connection without a reason`);
    return { kind, reason };
  }
  return { kind };
}

const fromApi = (c: ApiConnection): Connection => ({
  id: c.id,
  institution: c.institution,
  name: c.name,
  syncing: c.syncing,
  syncTime: c.syncTime ?? null,
  status: status(c),
  lastSucceededAt: c.lastSucceededAt ? new Date(c.lastSucceededAt) : null,
  nextSyncAt: c.nextSyncAt ? new Date(c.nextSyncAt) : null,
});

/**
 * The Credentials and a Challenge's answer among a request's variables go only into its body
 * (./call.ts).
 */
export function createScreenApiConnections(
  call: Call,
  subscribe: Subscribe,
): ConnectionsPort {
  return {
    async institutions() {
      const result = await call(
        "query { institutions { id name brandColor signInMethods { id label credentialFields { name label secret } } } }",
        undefined,
        (data: Pick<Query, "institutions">) => data.institutions,
      );
      return result.ok ? result : err("failed");
    },
    async list() {
      const result = await call(
        `query { connections { ${CONNECTION} } }`,
        undefined,
        (data: Pick<Query, "connections">) => data.connections.map(fromApi),
      );
      return result.ok ? result : err("failed");
    },
    async add({ requestId, institution, name, signInMethod, credentials }) {
      const input: AddConnectionInput = {
        requestId,
        institution,
        name,
        signInMethod,
        credentials: credentialInputs(credentials),
      };
      const result = await call(
        `mutation Add($input: AddConnectionInput!) { addConnection(input: $input) { ${CONNECTION} } }`,
        { input },
        (data: Pick<Mutation, "addConnection">) => fromApi(data.addConnection),
      );
      if (result.ok) return result;
      return err(isRefusal(result.error) ? result.error : "failed");
    },
    async syncNow(connectionId) {
      const result = await call(
        `mutation SyncNow($connectionId: ID!) { syncNow(connectionId: $connectionId) { ${CONNECTION} } }`,
        { connectionId },
        (data: Pick<Mutation, "syncNow">) => fromApi(data.syncNow),
      );
      if (result.ok) return result;
      return err(isSyncRefusal(result.error) ? result.error : "failed");
    },
    async updateCredentials({
      requestId,
      connectionId,
      signInMethod,
      credentials,
    }) {
      const input: UpdateCredentialsInput = {
        requestId,
        connectionId,
        signInMethod,
        credentials: credentialInputs(credentials),
      };
      const result = await call(
        `mutation Update($input: UpdateCredentialsInput!) { updateCredentials(input: $input) { ${CONNECTION} } }`,
        { input },
        (data: Pick<Mutation, "updateCredentials">) =>
          fromApi(data.updateCredentials),
      );
      if (result.ok) return result;
      return err(isUpdateRefusal(result.error) ? result.error : "failed");
    },
    async changeSettings(input) {
      const result = await call(
        `mutation Change($input: ConnectionSettingsInput!) { changeConnectionSettings(input: $input) { ${CONNECTION} } }`,
        { input },
        (data: Pick<Mutation, "changeConnectionSettings">) =>
          fromApi(data.changeConnectionSettings),
      );
      if (result.ok) return result;
      return err(isSettingsRefusal(result.error) ? result.error : "failed");
    },
    async remove(connectionId) {
      const result = await call(
        "mutation Delete($connectionId: ID!) { deleteConnection(connectionId: $connectionId) }",
        { connectionId },
        () => undefined,
      );
      if (result.ok) return result;
      return err(result.error === "syncing" ? "syncing" : "failed");
    },
    async answerChallenge(connectionId, answer) {
      const result = await call(
        `mutation Answer($connectionId: ID!, $answer: String!) { answerChallenge(connectionId: $connectionId, answer: $answer) { ${CONNECTION} } }`,
        { connectionId, answer },
        (data: Pick<Mutation, "answerChallenge">) =>
          fromApi(data.answerChallenge),
      );
      if (result.ok) return result;
      return err(isAnswerRefusal(result.error) ? result.error : "failed");
    },
    async approveChallenge(connectionId) {
      const result = await call(
        `mutation Approve($connectionId: ID!) { approveChallenge(connectionId: $connectionId) { ${CONNECTION} } }`,
        { connectionId },
        (data: Pick<Mutation, "approveChallenge">) =>
          fromApi(data.approveChallenge),
      );
      if (result.ok) return result;
      return err(isChallengeRefusal(result.error) ? result.error : "failed");
    },
    async skipChallenge(connectionId) {
      const result = await call(
        `mutation Skip($connectionId: ID!) { skipChallenge(connectionId: $connectionId) { ${CONNECTION} } }`,
        { connectionId },
        (data: Pick<Mutation, "skipChallenge">) => fromApi(data.skipChallenge),
      );
      if (result.ok) return result;
      return err(isChallengeRefusal(result.error) ? result.error : "failed");
    },
    watch(listener) {
      // AppSync filters on userId, so the selection names it.
      return subscribe<Pick<Subscription, "connectionChanged">>(
        "subscription { connectionChanged { userId connectionId status } }",
        { data: () => listener("changed"), state: listener },
      );
    },
  };
}
