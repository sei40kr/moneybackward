import {
  challengeAnswer,
  CONNECTION_NAME_MAX_LENGTH,
  CREDENTIAL_MAX_LENGTH,
  nextTimeOfDay,
  syncTimeOfDay,
  requestId as parseRequestId,
} from "@moneybackward/domain";
import {
  type AddConnectionError,
  type AnswerChallengeError,
  type Challenge,
  type ChallengeError,
  type ChangeSettingsError,
  type Connection,
  type ConnectionsPort,
  err,
  ok,
  type Result,
  type Institution,
  type DeleteConnectionError,
  type SyncNowError,
  type UpdateCredentialsError,
} from "../../ports";
import { isDeleting } from "../../connections";
import { accepts, demoChallenge, raise } from "./challenges";
import type { Seed } from "./seed";
import {
  load,
  type MemoryState,
  newId,
  type StoredChallenge,
  type StoredConnection,
  type StoredSync,
  update,
} from "./state";

const MEMORY_SYNC_MS = 2_000;

/** How long an in-memory sync takes to reach its Challenge, and to take an answer. */
const MEMORY_STEP_MS = 1_000;

/** How often the watch looks at the stored state. */
const WATCH_MS = 500;

const iso = (time: number) => new Date(time).toISOString();

const DAY_MS = 24 * 60 * 60_000;

function challengeFromStored(c: StoredChallenge): Challenge {
  const common = { id: c.id, hint: c.hint, expiresAt: new Date(c.expiresAt) };
  if (c.kind === "oneTimePassword") return { ...common, kind: c.kind };
  if (c.kind === "question") {
    if (!c.hint) throw new Error("A question without the question");
    return { ...common, kind: c.kind, hint: c.hint };
  }
  if (c.kind === "approval") {
    return { ...common, kind: c.kind, imageUrl: c.imageUrl };
  }
  if (!c.imageUrl) throw new Error("A CAPTCHA without an image");
  return { ...common, kind: c.kind, imageUrl: c.imageUrl };
}

const fromStored = (c: StoredConnection): Connection => ({
  id: c.id,
  institution: c.institution,
  name: c.name,
  status:
    c.status.kind === "awaitingChallenge"
      ? {
          kind: c.status.kind,
          challenge: challengeFromStored(c.status.challenge),
        }
      : c.status,
  lastSucceededAt: c.lastSucceededAt ? new Date(c.lastSucceededAt) : null,
  nextSyncAt: c.nextSyncAt ? new Date(c.nextSyncAt) : null,
  syncing: c.sync !== null,
  syncTime: c.syncTime,
});

/** The Connection once its sync took `sync`'s step. */
function take(c: StoredConnection, { step, at }: StoredSync): StoredConnection {
  const time = Date.parse(at);
  // shortcut: a day after the sync rather than at a Sync Time, enough for the screens.
  const nextSyncAt = c.nextSyncAt ?? iso(time + DAY_MS);
  switch (step) {
    case "raise":
      if (!c.challenge) throw new Error(`${c.name} raises no Challenge`);
      return { ...c, ...raise(c.challenge, time) };
    case "pass":
      return {
        ...c,
        status: { kind: "healthy" },
        sync: { step: "succeed", at: iso(time + MEMORY_SYNC_MS) },
      };
    // A success resumes a paused Connection.
    case "succeed":
      return {
        ...c,
        status: { kind: "healthy" },
        lastSucceededAt: at,
        nextSyncAt,
        sync: null,
      };
    case "fail":
      return {
        ...c,
        status: { kind: "failing", reason: "challengeUnanswered" },
        nextSyncAt,
        sync: null,
      };
  }
}

/** Takes each sync's steps whose time has come. */
function advance(connections: StoredConnection[], now: number) {
  connections.forEach((c, i) => {
    let next = c;
    while (next.sync && Date.parse(next.sync.at) <= now) {
      next = take(next, next.sync);
    }
    connections[i] = next;
  });
}

/** How long the in-memory port takes to delete a Connection in the background. */
const MEMORY_DELETION_MS = 2_000;

/** Ends each sync and each deletion of the User's Connections whose time has come. */
function settle(
  state: Pick<MemoryState, "connections" | "accounts" | "transactions">,
  session: string,
) {
  const now = Date.now();
  const mine = state.connections[session] ?? [];
  advance(mine, now);
  const gone = new Set(
    mine
      .filter((c) => c.deletionEndsAt && Date.parse(c.deletionEndsAt) <= now)
      .map((c) => c.id),
  );
  if (gone.size === 0) return;
  state.connections[session] = mine.filter((c) => !gone.has(c.id));
  const accounts = state.accounts[session] ?? [];
  for (const account of accounts) {
    if (gone.has(account.connectionId)) delete state.transactions[account.id];
  }
  state.accounts[session] = accounts.filter((a) => !gone.has(a.connectionId));
}

const startSync = (c: StoredConnection) => {
  const now = Date.now();
  c.sync = c.challenge
    ? { step: "raise", at: iso(now + MEMORY_STEP_MS) }
    : { step: "succeed", at: iso(now + MEMORY_SYNC_MS) };
};

/** The Connection's Challenge, if it can still be answered, in user-api's order of refusals. */
function answerable(
  state: MemoryState,
  id: string,
): Result<
  { connection: StoredConnection; challenge: StoredChallenge },
  ChallengeError
> {
  if (!state.session) return err("failed");
  settle(state, state.session);
  const connection = state.connections[state.session]?.find((c) => c.id === id);
  if (!connection) return err("connectionNotFound");
  if (connection.status.kind !== "awaitingChallenge") {
    return err("noChallenge");
  }
  const { challenge } = connection.status;
  if (Date.parse(challenge.expiresAt) <= Date.now()) {
    return err("challengeExpired");
  }
  if (challenge.answered) return err("challengeAnswered");
  return ok({ connection, challenge });
}

/** Why user-api would refuse the Credentials, if it would. */
function checkCredentials(
  institution: Institution,
  signInMethod: string,
  credentials: Readonly<Record<string, string>>,
) {
  const method = institution.signInMethods.find((m) => m.id === signInMethod);
  if (!method) return "unknownSignInMethod";
  const fields = new Set(method.credentialFields.map((f) => f.name));
  if (Object.keys(credentials).some((key) => !fields.has(key))) {
    return "unknownCredential";
  }
  if ([...fields].some((field) => !credentials[field]?.trim())) {
    return "missingCredential";
  }
  if (
    Object.values(credentials).some(
      (value) => [...value].length > CREDENTIAL_MAX_LENGTH,
    )
  ) {
    return "credentialTooLong";
  }
  return null;
}

/** Refuses what user-api refuses, in the same terms. */
export function createMemoryConnections(seed: Seed): ConnectionsPort {
  return {
    async institutions() {
      return ok(load(seed).institutions);
    },
    async list() {
      return update(
        seed,
        ({ session, connections, accounts, transactions }) => {
          if (!session) return err("failed");
          settle({ connections, accounts, transactions }, session);
          return ok((connections[session] ?? []).map(fromStored));
        },
      );
    },
    async add({ requestId, institution, name, signInMethod, credentials }) {
      return update(seed, (state): Result<Connection, AddConnectionError> => {
        if (!state.session) return err("failed");
        const request = parseRequestId(requestId);
        if (!request.ok) return err("invalidRequestId");
        const offered = state.institutions.find((i) => i.id === institution);
        if (!offered) return err("institutionNotOffered");
        const trimmed = name.trim();
        if ([...trimmed].length > CONNECTION_NAME_MAX_LENGTH) {
          return err("nameTooLong");
        }
        const refused = checkCredentials(offered, signInMethod, credentials);
        if (refused) return err(refused);

        const mine = state.connections[state.session] ?? [];
        state.connections[state.session] = mine;
        const key = `${state.session}/${request.value}`;
        const done = state.requests[key];
        if (done && done.kind !== "Connection") return err("invalidRequestId");
        const existing = mine.find((c) => c.id === done?.id);
        if (existing) return ok(fromStored(existing));
        const added: StoredConnection = {
          id: newId(),
          institution,
          name: trimmed || offered.name,
          status: { kind: "healthy" },
          lastSucceededAt: null,
          nextSyncAt: new Date(Date.now() + DAY_MS).toISOString(),
          syncTime: null,
          sync: null,
          challenge: demoChallenge(credentials.loginId ?? ""),
        };
        mine.push(added);
        state.requests[key] = { kind: "Connection", id: added.id };
        const answer = fromStored(added);
        // The first sync, which user-api starts too.
        startSync(added);
        return ok(answer);
      });
    },
    async syncNow(id) {
      return update(seed, (state): Result<Connection, SyncNowError> => {
        if (!state.session) return err("failed");
        settle(state, state.session);
        const mine = state.connections[state.session] ?? [];
        const connection = mine.find((c) => c.id === id);
        if (!connection) return err("connectionNotFound");
        if (isDeleting(connection)) return err("deleting");
        if (connection.sync !== null) return err("syncing");
        const { status } = connection;
        if (
          status.kind === "paused" &&
          status.reason === "credentialsRejected"
        ) {
          return err("credentialsRejected");
        }
        // As user-api answers: the sync holds the Connection only once it begins.
        const answer = fromStored(connection);
        startSync(connection);
        return ok(answer);
      });
    },
    async updateCredentials({
      requestId,
      connectionId,
      signInMethod,
      credentials,
    }) {
      return update(
        seed,
        (state): Result<Connection, UpdateCredentialsError> => {
          if (!state.session) return err("failed");
          const request = parseRequestId(requestId);
          if (!request.ok) return err("invalidRequestId");
          settle(state, state.session);
          const mine = state.connections[state.session] ?? [];
          const connection = mine.find((c) => c.id === connectionId);
          if (!connection) return err("connectionNotFound");
          if (isDeleting(connection)) return err("deleting");
          const key = `${state.session}/${request.value}`;
          const done = state.requests[key];
          if (done) {
            // Sent again: replaces nothing more, and starts no second sync.
            return done.kind === "CredentialsReplaced" &&
              done.id === connectionId
              ? ok(fromStored(connection))
              : err("invalidRequestId");
          }
          if (connection.sync !== null) return err("syncing");
          const institution = state.institutions.find(
            (i) => i.id === connection.institution,
          );
          if (!institution) return err("failed");
          const refused = checkCredentials(
            institution,
            signInMethod,
            credentials,
          );
          if (refused) return err(refused);
          state.requests[key] = {
            kind: "CredentialsReplaced",
            id: connection.id,
          };
          const replaced: StoredConnection = {
            ...connection,
            challenge: demoChallenge(credentials.loginId ?? ""),
          };
          const resumed: StoredConnection =
            replaced.status.kind === "paused"
              ? {
                  ...replaced,
                  status: { kind: "healthy" },
                  nextSyncAt: new Date(Date.now() + DAY_MS).toISOString(),
                }
              : replaced;
          mine[mine.indexOf(connection)] = resumed;
          const answer = fromStored(resumed);
          startSync(resumed);
          return ok(answer);
        },
      );
    },
    async changeSettings({ connectionId, name, syncTime }) {
      return update(seed, (state): Result<Connection, ChangeSettingsError> => {
        if (!state.session) return err("failed");
        settle(state, state.session);
        const mine = state.connections[state.session] ?? [];
        const connection = mine.find((c) => c.id === connectionId);
        if (!connection) return err("connectionNotFound");
        if (isDeleting(connection)) return err("deleting");
        const trimmed = name.trim();
        if ([...trimmed].length > CONNECTION_NAME_MAX_LENGTH) {
          return err("nameTooLong");
        }
        const institution = state.institutions.find(
          (i) => i.id === connection.institution,
        );
        const changed: StoredConnection = {
          ...connection,
          name: trimmed || (institution?.name ?? connection.name),
          syncTime,
          nextSyncAt:
            connection.status.kind === "paused"
              ? null
              : nextTimeOfDay(
                  syncTimeOfDay(
                    syncTime
                      ? { kind: "chosen", at: syncTime }
                      : { kind: "automatic" },
                    connection.id,
                  ),
                  new Date(),
                ).toISOString(),
        };
        mine[mine.indexOf(connection)] = changed;
        return ok(fromStored(changed));
      });
    },
    async remove(id) {
      return update(seed, (state): Result<void, DeleteConnectionError> => {
        if (!state.session) return err("failed");
        settle(state, state.session);
        const mine = state.connections[state.session] ?? [];
        const connection = mine.find((c) => c.id === id);
        if (!connection) return ok(undefined);
        if (connection.sync) return err("syncing");
        mine[mine.indexOf(connection)] = {
          ...connection,
          status: { kind: "deleting" },
          nextSyncAt: null,
          deletionEndsAt: new Date(
            Date.now() + MEMORY_DELETION_MS,
          ).toISOString(),
        };
        return ok(undefined);
      });
    },
    async answerChallenge(id, answer) {
      const parsed = challengeAnswer(answer);
      if (!parsed.ok) return parsed;
      return update(seed, (state): Result<Connection, AnswerChallengeError> => {
        const found = answerable(state, id);
        if (!found.ok) return found;
        const { connection, challenge } = found.value;
        if (challenge.kind === "approval") return err("failed");
        challenge.answered = true;
        // Only whether it was right is kept; a wrong one ends the sync, as dev's demo does.
        connection.sync = {
          step:
            parsed.value.kind === "answered" &&
            accepts(challenge.kind, parsed.value.text)
              ? "pass"
              : "fail",
          at: iso(Date.now() + MEMORY_STEP_MS),
        };
        return ok(fromStored(connection));
      });
    },
    async approveChallenge(id) {
      return update(seed, (state): Result<Connection, ChallengeError> => {
        const found = answerable(state, id);
        if (!found.ok) return found;
        const { connection, challenge } = found.value;
        // user-api refuses it as wrongKind, which the screens never send and see as "failed".
        if (challenge.kind !== "approval") return err("failed");
        challenge.answered = true;
        connection.sync = {
          step: "pass",
          at: iso(Date.now() + MEMORY_STEP_MS),
        };
        return ok(fromStored(connection));
      });
    },
    async skipChallenge(id) {
      return update(seed, (state): Result<Connection, ChallengeError> => {
        const found = answerable(state, id);
        if (!found.ok) return found;
        const { connection, challenge } = found.value;
        challenge.answered = true;
        connection.sync = {
          step: "fail",
          at: iso(Date.now() + MEMORY_STEP_MS),
        };
        return ok(fromStored(connection));
      });
    },
    /**
     * Looks at the stored state often, and reports what dev's sync publishes: a sync started or
     * ended, a status changed, or a Challenge's image replaced.
     */
    watch(listener) {
      const seen = new Map<
        string,
        { status: string; image: string | null; running: boolean }
      >();
      const look = () => {
        const mine = update(seed, (state) => {
          if (!state.session) return [];
          settle(state, state.session);
          return state.connections[state.session] ?? [];
        });
        let changed = false;
        for (const c of mine) {
          const before = seen.get(c.id);
          const now = {
            status: c.status.kind,
            image:
              c.status.kind === "awaitingChallenge"
                ? c.status.challenge.imageUrl
                : null,
            running: c.sync !== null,
          };
          if (
            before &&
            (before.status !== now.status ||
              before.image !== now.image ||
              before.running !== now.running)
          ) {
            changed = true;
          }
          seen.set(c.id, now);
        }
        if (changed) listener("changed");
      };
      look();
      listener("live");
      const timer = setInterval(look, WATCH_MS);
      return () => clearInterval(timer);
    },
  };
}
