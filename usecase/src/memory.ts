import {
  type Account,
  type AccountId,
  type Balance,
  type Challenge,
  type ChallengeAnswer,
  type ChallengeId,
  type Connection,
  type ConnectionId,
  type Credentials,
  type DateRange,
  type Notification,
  PUSH_SUBSCRIPTIONS_PER_USER,
  type PushSubscription,
  type RememberedDevice,
  type RequestId,
  type TimeOfDay,
  includes,
  isDeleting,
  type Session,
  type SessionId,
  startDeletion,
  type Transaction,
  type TransactionId,
  type UserId,
  type Statement,
} from "@moneybackward/domain";
import type {
  ChallengeAnswers,
  ChallengeImage,
  ChallengeImages,
  ConnectionChanges,
} from "./challenges";
import type { Connections, SyncLease } from "./connections";
import type {
  CredentialsOwner,
  CredentialsSealer,
  SealedCredentials,
} from "./credentials";
import type { DeletionStarter } from "./delete-connection";
import type {
  Accounts,
  Balances,
  Offsets,
  Statements,
  Transactions,
} from "./records";
import type {
  NotificationSettings,
  Notifier,
  PushSubscriptions,
} from "./notifications";
import type { PasswordChanges, UserSessions } from "./sessions";
import type {
  CredentialsOpener,
  RememberedDevices,
  InstitutionKeyMacs,
  SyncSchedules,
  SyncStarter,
} from "./sync";

/** In-memory ports for tests. */

export class MemoryConnections implements Connections {
  readonly saved = new Map<
    string,
    { connection: Connection; credentials: SealedCredentials }
  >();

  async find(userId: UserId, id: ConnectionId) {
    return this.saved.get(`${userId}/${id}`)?.connection;
  }

  async findWithLease(userId: UserId, id: ConnectionId) {
    const key = `${userId}/${id}`;
    const saved = this.saved.get(key);
    const lease = this.leases.get(key);
    return saved && { connection: saved.connection, ...(lease && { lease }) };
  }

  async list(userId: UserId) {
    return [...this.saved.values()]
      .map(({ connection }) => connection)
      .filter((connection) => connection.userId === userId)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((connection) => {
        const lease = this.leases.get(`${userId}/${connection.id}`);
        return { connection, ...(lease && { lease }) };
      });
  }

  /** What each request did to which Connection, by `userId/requestId`. */
  readonly requests = new Map<
    string,
    { kind: "added" | "credentialsReplaced"; id: ConnectionId }
  >();

  async addedBy(
    userId: UserId,
    requestId: RequestId,
  ): Promise<Connection | "requestTaken" | undefined> {
    const done = this.requests.get(`${userId}/${requestId}`);
    if (done?.kind !== "added") return done && "requestTaken";
    return this.find(userId, done.id);
  }

  async add(
    connection: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
  ): Promise<Connection | "requestTaken"> {
    const existing = await this.addedBy(connection.userId, requestId);
    if (existing) return existing;
    this.requests.set(`${connection.userId}/${requestId}`, {
      kind: "added",
      id: connection.id,
    });
    this.saved.set(`${connection.userId}/${connection.id}`, {
      connection,
      credentials,
    });
    return connection;
  }

  async replaceCredentials(
    before: Connection,
    after: Connection,
    credentials: SealedCredentials,
    requestId: RequestId,
    now: Date,
  ) {
    const request = `${before.userId}/${requestId}`;
    const key = `${before.userId}/${before.id}`;
    const saved = this.saved.get(key);
    if (saved && isDeleting(saved.connection)) return "deleting";
    const done = this.requests.get(request);
    if (done) {
      return done.kind === "credentialsReplaced" && done.id === before.id
        ? "repeated"
        : "requestTaken";
    }
    if (!saved) return "gone";
    const held = this.leases.get(key);
    if (
      (held && held.expiresAt > now) ||
      JSON.stringify(saved.connection.status) !== JSON.stringify(before.status)
    ) {
      return "busy";
    }
    this.requests.set(request, { kind: "credentialsReplaced", id: before.id });
    const { status, notifiedFailure } = after;
    this.saved.set(key, {
      connection: { ...saved.connection, status, notifiedFailure },
      credentials,
    });
    return "replaced";
  }

  async saveSettings(connection: Connection) {
    const key = `${connection.userId}/${connection.id}`;
    const saved = this.saved.get(key);
    if (!saved) return "gone";
    if (isDeleting(saved.connection)) return "deleting";
    const { name, syncTime } = connection;
    this.saved.set(key, {
      ...saved,
      connection: { ...saved.connection, name, syncTime },
    });
    return "saved";
  }

  async startDeletion(userId: UserId, id: ConnectionId, now: Date) {
    const key = `${userId}/${id}`;
    const saved = this.saved.get(key);
    if (!saved) return "gone";
    const held = this.leases.get(key);
    if (held && held.expiresAt > now) return "busy";
    this.leases.delete(key);
    this.saved.set(key, {
      ...saved,
      connection: startDeletion(saved.connection, now),
    });
    return "started";
  }

  async failDeletion(userId: UserId, id: ConnectionId) {
    const key = `${userId}/${id}`;
    const saved = this.saved.get(key);
    if (saved?.connection.status.kind !== "deleting") return;
    this.saved.set(key, {
      ...saved,
      connection: { ...saved.connection, status: { kind: "deletionFailed" } },
    });
  }

  async delete(userId: UserId, id: ConnectionId) {
    this.saved.delete(`${userId}/${id}`);
    this.leases.delete(`${userId}/${id}`);
    for (const [key, done] of this.requests) {
      if (key.startsWith(`${userId}/`) && done.id === id) {
        this.requests.delete(key);
      }
    }
  }

  readonly leases = new Map<string, SyncLease>();

  async startSync(
    userId: UserId,
    id: ConnectionId,
    lease: SyncLease,
    now: Date,
  ) {
    const key = `${userId}/${id}`;
    const saved = this.saved.get(key);
    if (!saved || isDeleting(saved.connection)) return undefined;
    const held = this.leases.get(key);
    if (held && held.expiresAt > now) return "busy";
    this.leases.set(key, lease);
    return saved.connection;
  }

  async saveSyncStatus(connection: Connection, token: string) {
    const key = `${connection.userId}/${connection.id}`;
    const saved = this.saved.get(key);
    if (!saved || this.leases.get(key)?.token !== token) return false;
    this.saved.set(key, {
      ...saved,
      connection: { ...saved.connection, status: connection.status },
    });
    return true;
  }

  async endSync(connection: Connection, token: string) {
    const key = `${connection.userId}/${connection.id}`;
    const saved = this.saved.get(key);
    if (!saved || this.leases.get(key)?.token !== token) return false;
    this.leases.delete(key);
    const { status, lastSucceededAt, notifiedFailure } = connection;
    this.saved.set(key, {
      ...saved,
      connection: {
        ...saved.connection,
        status,
        lastSucceededAt,
        notifiedFailure,
      },
    });
    return true;
  }
}

/** Seals by reversing the bytes, so tests can tell sealed from plain. */
export const memorySealer: CredentialsSealer = {
  async seal(credentials, owner) {
    const bytes = new TextEncoder().encode(JSON.stringify(credentials));
    return {
      ciphertext: bytes.reverse(),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new TextEncoder().encode(JSON.stringify(owner)),
    };
  },
};

/** Marks the key, so tests can tell a MAC from the key it stands in for. */
export const memoryKeyMacs: InstitutionKeyMacs = {
  async mac(key) {
    return `mac:${key}`;
  },
};

/** Keeps each owner's Remembered Device as it was given, whichever run gives it. */
export class MemoryRememberedDevices implements RememberedDevices {
  readonly kept = new Map<string, RememberedDevice>();

  async recall(owner: CredentialsOwner) {
    return this.kept.get(`${owner.userId}/${owner.connectionId}`);
  }

  async remember(
    owner: CredentialsOwner,
    _runId: string,
    device: RememberedDevice,
  ) {
    this.kept.set(`${owner.userId}/${owner.connectionId}`, device);
  }

  async forget(owner: CredentialsOwner) {
    this.kept.delete(`${owner.userId}/${owner.connectionId}`);
  }
}

/** Opens the Credentials stored for each owner as they were given. */
export class MemoryCredentialsOpener implements CredentialsOpener {
  readonly stored = new Map<string, Credentials>();

  async open(owner: CredentialsOwner) {
    const credentials = this.stored.get(
      `${owner.userId}/${owner.connectionId}`,
    );
    if (!credentials) throw new Error("No Credentials stored");
    return credentials;
  }
}

export class MemorySyncStarter implements SyncStarter {
  readonly started: CredentialsOwner[] = [];

  async start(owner: CredentialsOwner) {
    this.started.push(owner);
  }
}

export class MemoryDeletionStarter implements DeletionStarter {
  readonly started: CredentialsOwner[] = [];

  async start(owner: CredentialsOwner) {
    this.started.push(owner);
  }
}

export class MemorySyncSchedules implements SyncSchedules {
  /** Each Connection's time of day, by `userId/connectionId`. */
  readonly scheduled = new Map<string, TimeOfDay>();

  async schedule(owner: CredentialsOwner, at: TimeOfDay) {
    const key = `${owner.userId}/${owner.connectionId}`;
    if (!this.scheduled.has(key)) this.scheduled.set(key, at);
  }

  async reschedule(owner: CredentialsOwner, at: TimeOfDay) {
    this.scheduled.set(`${owner.userId}/${owner.connectionId}`, at);
  }

  async unschedule(owner: CredentialsOwner) {
    this.scheduled.delete(`${owner.userId}/${owner.connectionId}`);
  }
}

export class MemoryAccounts implements Accounts {
  readonly saved = new Map<string, Account>();

  /** `statements`, when given, loses an Account's Statements with it. */
  constructor(private readonly statements?: MemoryStatements) {}

  async find(userId: UserId, id: AccountId) {
    return this.saved.get(`${userId}/${id}`);
  }

  async list(userId: UserId) {
    return [...this.saved.entries()]
      .filter(([key]) => key.startsWith(`${userId}/`))
      .map(([, account]) => account);
  }

  async ofConnection(userId: UserId, connectionId: ConnectionId) {
    return (await this.list(userId)).filter(
      (account) => account.connectionId === connectionId,
    );
  }

  async save(userId: UserId, account: Account) {
    this.saved.set(`${userId}/${account.id}`, account);
  }

  // shortcut: removes the Account and its Statements alone, not its Balances and Transactions; link
  // them once a test needs them gone.
  async remove(userId: UserId, id: AccountId) {
    const statements = (await this.statements?.ofAccount(userId, id)) ?? [];
    await this.statements?.remove(userId, statements);
    this.saved.delete(`${userId}/${id}`);
  }
}

export class MemoryBalances implements Balances {
  readonly recorded = new Map<string, Balance>();

  async record(userId: UserId, balance: Balance) {
    const at = balance.recordedAt.toISOString();
    this.recorded.set(`${userId}/${balance.accountId}/${at}`, balance);
  }
}

export class MemoryTransactions implements Transactions {
  /** In creation order, as Map keeps the order keys were first set. */
  readonly saved = new Map<string, Transaction>();

  async inPeriod(userId: UserId, accountId: AccountId, period: DateRange) {
    return [...this.saved.entries()]
      .filter(([key]) => key.startsWith(`${userId}/`))
      .map(([, transaction]) => transaction)
      .filter(
        (transaction) =>
          transaction.accountId === accountId &&
          includes(period, transaction.revisions[0].usedOn),
      );
  }

  async oldestPendingOn(userId: UserId, accountId: AccountId) {
    return [...this.saved.entries()]
      .filter(
        ([key, transaction]) =>
          key.startsWith(`${userId}/`) &&
          transaction.accountId === accountId &&
          transaction.status.kind === "pending",
      )
      .map(([, transaction]) => transaction.revisions[0].usedOn)
      .sort()[0];
  }

  async find(userId: UserId, accountId: AccountId, id: TransactionId) {
    const transaction = this.saved.get(`${userId}/${id}`);
    return transaction?.accountId === accountId ? transaction : undefined;
  }

  async save(
    userId: UserId,
    transactions: readonly Transaction[],
    signal?: AbortSignal,
  ) {
    for (const transaction of transactions) {
      signal?.throwIfAborted();
      this.saved.set(`${userId}/${transaction.id}`, transaction);
    }
  }
}

export class MemoryStatements implements Statements {
  readonly saved = new Map<string, Statement>();

  private key = (userId: UserId, s: Statement) =>
    `${userId}/${s.accountId}/${s.month}`;

  async list(userId: UserId) {
    return [...this.saved.entries()]
      .filter(([key]) => key.startsWith(`${userId}/`))
      .map(([, statement]) => statement);
  }

  async ofAccount(userId: UserId, accountId: AccountId) {
    return (await this.list(userId)).filter((s) => s.accountId === accountId);
  }

  async save(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ) {
    for (const s of statements) {
      signal?.throwIfAborted();
      this.saved.set(this.key(userId, s), s);
    }
  }

  async remove(
    userId: UserId,
    statements: readonly Statement[],
    signal?: AbortSignal,
  ) {
    for (const s of statements) {
      signal?.throwIfAborted();
      this.saved.delete(this.key(userId, s));
    }
  }
}

export class MemoryOffsets implements Offsets {
  private readonly versions = new Map<UserId, number>();

  constructor(private readonly transactions: MemoryTransactions) {}

  async version(userId: UserId) {
    return this.versions.get(userId) ?? 0;
  }

  async save(
    userId: UserId,
    transactions: readonly Transaction[],
    version: number,
    signal?: AbortSignal,
  ) {
    if ((await this.version(userId)) !== version) return false;
    const stored = transactions.map((t) =>
      this.transactions.saved.get(`${userId}/${t.id}`),
    );
    if (stored.includes(undefined)) return false;
    this.versions.set(userId, version + 1);
    await this.transactions.save(
      userId,
      transactions.map((t, i) => {
        const { offset: _, ...rest } = stored[i] as Transaction;
        return t.offset ? { ...rest, offset: t.offset } : rest;
      }),
      signal,
    );
    return true;
  }
}

export class MemoryChallengeAnswers implements ChallengeAnswers {
  /** By `userId/connectionId/challengeId`: the answer until it is taken, then null. */
  private readonly stored = new Map<string, ChallengeAnswer | null>();

  async give(
    owner: CredentialsOwner,
    challenge: Challenge,
    answer: ChallengeAnswer,
  ) {
    const key = `${owner.userId}/${owner.connectionId}/${challenge.id}`;
    if (this.stored.has(key)) return false;
    this.stored.set(key, answer);
    return true;
  }

  async take(owner: CredentialsOwner, id: ChallengeId) {
    const key = `${owner.userId}/${owner.connectionId}/${id}`;
    const answer = this.stored.get(key);
    if (!answer) return undefined;
    this.stored.set(key, null);
    return answer;
  }

  async forget(owner: CredentialsOwner) {
    const prefix = `${owner.userId}/${owner.connectionId}/`;
    for (const key of this.stored.keys()) {
      if (key.startsWith(prefix)) this.stored.delete(key);
    }
  }

  /** How many answers it holds, taken or not. */
  get size() {
    return this.stored.size;
  }
}

const imageKey = (owner: CredentialsOwner, challenge: Challenge) =>
  `${owner.userId}/${owner.connectionId}/${challenge.id}/${challenge.imageGeneration}`;

export class MemoryChallengeImages implements ChallengeImages {
  /** By `userId/connectionId/challengeId/imageGeneration`. */
  readonly stored = new Map<string, ChallengeImage>();

  async put(
    owner: CredentialsOwner,
    challenge: Challenge,
    image: ChallengeImage,
  ) {
    this.stored.set(imageKey(owner, challenge), image);
  }

  async url(owner: CredentialsOwner, challenge: Challenge) {
    return `https://images.example/${imageKey(owner, challenge)}`;
  }

  async remove(owner: CredentialsOwner) {
    const prefix = `${owner.userId}/${owner.connectionId}/`;
    for (const key of this.stored.keys()) {
      if (key.startsWith(prefix)) this.stored.delete(key);
    }
  }
}

export class MemoryConnectionChanges implements ConnectionChanges {
  readonly published: Connection[] = [];

  async publish(connection: Connection) {
    this.published.push(connection);
  }
}

export class MemoryUserSessions implements UserSessions {
  readonly held = new Map<UserId, Session[]>();
  readonly signedOutEverywhere: UserId[] = [];

  async list(user: UserId) {
    return [...(this.held.get(user) ?? [])];
  }

  async revoke(user: UserId, id: SessionId) {
    const held = this.held.get(user) ?? [];
    const rest = held.filter((session) => session.id !== id);
    this.held.set(user, rest);
    return rest.length < held.length;
  }

  async signOutEverywhere(user: UserId) {
    this.held.delete(user);
    this.signedOutEverywhere.push(user);
  }
}

export class MemoryPasswordChanges implements PasswordChanges {
  readonly changed = new Map<UserId, Date>();

  async lastChangedAt(userId: UserId) {
    return this.changed.get(userId);
  }

  async record(userId: UserId, at: Date) {
    this.changed.set(userId, at);
  }
}

/** Accounts, Statements, Transactions and Offsets that know one another, as one table's do. */
export function memoryRecords() {
  const statements = new MemoryStatements();
  const transactions = new MemoryTransactions();
  return {
    accounts: new MemoryAccounts(statements),
    statements,
    transactions,
    offsets: new MemoryOffsets(transactions),
  };
}

/** Keeps what it was asked to send. */
export class MemoryNotifier implements Notifier {
  readonly sent: Notification[] = [];

  async notify(notification: Notification) {
    this.sent.push(notification);
  }
}

export class MemoryPushSubscriptions implements PushSubscriptions {
  readonly saved = new Map<UserId, PushSubscription[]>();

  async add(userId: UserId, subscription: PushSubscription) {
    const held = this.saved.get(userId) ?? [];
    if (held.some(({ endpoint }) => endpoint === subscription.endpoint)) return;
    this.saved.set(
      userId,
      [...held, subscription].slice(-PUSH_SUBSCRIPTIONS_PER_USER),
    );
  }

  async remove(userId: UserId, endpoint: string) {
    const held = this.saved.get(userId) ?? [];
    this.saved.set(
      userId,
      held.filter((subscription) => subscription.endpoint !== endpoint),
    );
  }

  async ofUser(userId: UserId) {
    return [...(this.saved.get(userId) ?? [])];
  }
}

export class MemoryNotificationSettings implements NotificationSettings {
  readonly emailOff = new Set<UserId>();

  async emailOn(userId: UserId) {
    return !this.emailOff.has(userId);
  }

  async setEmail(userId: UserId, on: boolean) {
    if (on) this.emailOff.delete(userId);
    else this.emailOff.add(userId);
  }
}
