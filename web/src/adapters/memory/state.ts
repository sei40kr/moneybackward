import { monotonicFactory } from "ulid";
import type {
  Account,
  Challenge,
  Connection,
  ConnectionStatus,
  Institution,
  Revision,
  Transaction,
} from "../../ports";
import { jstDay, shiftMonth } from "../../transactions";
import { type DemoChallenge, raise } from "./challenges";
import type { Seed, SeedConnection } from "./seed";

/** Mints IDs as the server does: ULIDs, in the order they are made. */
export const newId = monotonicFactory();

/** A reset or address verification email the in-memory port "sent". */
export type Mail = { to: string; code: string };

/** A Session as JSON keeps it. */
export type StoredSession = {
  id: string;
  device: string;
  country?: string;
  lastUsedAt: string;
};

/** A Challenge as JSON keeps it. Never its answer. */
export type StoredChallenge = {
  id: string;
  kind: Challenge["kind"];
  hint: string | null;
  expiresAt: string;
  /** A CAPTCHA's, or an approval's QR code; null for a one-time password or an approval by notification. */
  imageUrl: string | null;
  /** Answered or skipped already. */
  answered: boolean;
};

export type StoredStatus =
  | Exclude<ConnectionStatus, { kind: "awaitingChallenge" }>
  | { kind: "awaitingChallenge"; challenge: StoredChallenge };

/**
 * What the sync running now does next, and when: "raise" its Challenge, "pass" it with a right
 * answer, "succeed", or "fail" as challengeUnanswered.
 */
export type StoredSync = {
  step: "raise" | "pass" | "succeed" | "fail";
  at: string;
};

/** A Connection as JSON keeps it. */
export type StoredConnection = Omit<
  Connection,
  "status" | "lastSucceededAt" | "nextSyncAt" | "syncing"
> & {
  status: StoredStatus;
  lastSucceededAt: string | null;
  nextSyncAt: string | null;
  /** The sync running now; null while none runs. */
  sync: StoredSync | null;
  /** The Challenge each of its syncs raises, as the demo's login IDs make dev's do. */
  challenge?: DemoChallenge;
  /** When the deletion going on ends, and the Connection is gone. */
  deletionEndsAt?: string;
};

/** A Transaction as JSON keeps it. */
export type StoredTransaction = Omit<Transaction, "revisions" | "offset"> & {
  revisions: (Omit<Revision, "recordedAt"> & { recordedAt: string })[];
  offset?: Transaction["offset"];
};

export type MemoryState = {
  passwords: Record<string, string>;
  /** Users still on the temporary password from their invite email. */
  temporary: string[];
  /** The User who signed in with a temporary password and has yet to set their own. */
  awaitingNewPassword: string | null;
  resetCodes: Record<string, string>;
  /** The email of the signed-in User. */
  session: string | null;
  /** This device's Session among the signed-in User's. */
  sessionId: string | null;
  /** Each User's Sessions, by email. */
  sessions: Record<string, StoredSession[]>;
  /** When each User last changed their password, by email. */
  passwordChangedAt: Record<string, string>;
  /** The address the signed-in User is changing theirs to, and the code sent to it. */
  pendingEmail: Mail | null;
  outbox: Mail[];
  /** The Institutions offered. */
  institutions: Institution[];
  /** Each User's Connections, by email. Credentials are checked and dropped, never kept. */
  connections: Record<string, StoredConnection[]>;
  /** What each request did, by `email/requestId`. */
  requests: Record<string, Done>;
  /** Each User's Accounts, by email. */
  accounts: Record<string, Account[]>;
  /** Each Account's Transactions, by Account ID, in the order they were created. */
  transactions: Record<string, StoredTransaction[]>;
  /** The Users who turned email notifications off, by email. */
  emailOff: string[];
  /** This device's Web Push, as the browser would have it. */
  push: FakePush;
};

/**
 * What the browser says of notifications on this device: its permission, or that it offers no Web
 * Push; how many times the page asked for permission; and whether it holds a subscription, which
 * it holds for the device, not for whoever signed in. The e2e tests set the permission to stand
 * for a browser that blocked or lacks it.
 */
export type FakePush = {
  permission: NotificationPermission | "unsupported";
  asked: number;
  subscribed: boolean;
};

/** What a request did: added a Connection, or replaced its Credentials. */
export type Done = {
  kind: "Connection" | "CredentialsReplaced";
  id: string;
};

/**
 * Kept in sessionStorage so that a reload of the page, which the e2e tests do when they open
 * a link, keeps what the User has done so far. The version changes whenever MemoryState changes
 * shape, so a tab's state from before is dropped instead of misread.
 */
export const MEMORY_KEY = "mb-memory-v8";

/** A seeded Connection awaiting its Challenge has the Answer Window's last minutes left. */
const SEED_WINDOW_LEFT_MS = 8 * 60_000;

function seedStatus(
  c: SeedConnection,
  now: number,
): Pick<StoredConnection, "status" | "sync"> {
  if (c.status.kind !== "awaitingChallenge") {
    return { status: c.status, sync: null };
  }
  return raise(c.status.challenge, now, SEED_WINDOW_LEFT_MS);
}

function initialState(seed: Seed): MemoryState {
  const now = Date.now();
  const minutesAgo = (minutes: number) =>
    new Date(now - minutes * 60_000).toISOString();
  const daysAgo = (days: number) =>
    jstDay(new Date(now - days * 24 * 60 * 60_000));
  const accounts = seed.users.flatMap((u) =>
    (u.connections ?? []).flatMap((c) =>
      (c.accounts ?? []).map((a) => ({
        email: u.email,
        account: {
          id: a.id,
          connectionId: c.id,
          kind: a.kind,
          name: a.name,
        },
        transactions: (a.transactions ?? []).map((t): StoredTransaction => ({
          id: t.id,
          status:
            t.status === "posted"
              ? {
                  kind: t.status,
                  postedOn:
                    t.postedDaysAgo === undefined
                      ? null
                      : daysAgo(t.postedDaysAgo),
                }
              : { kind: t.status },
          revisions: t.revisions.map((r) => ({
            amount: t.amount,
            usedOn: daysAgo(t.usedDaysAgo),
            description: r.description,
            recordedAt: minutesAgo(r.recordedMinutesAgo),
          })),
          // Billed for the month before the one it is debited in.
          offset: t.paysCard
            ? {
                cardAccountId: t.paysCard,
                month: shiftMonth(daysAgo(t.usedDaysAgo).slice(0, 7), -1),
              }
            : null,
        })),
      })),
    ),
  );
  return {
    passwords: Object.fromEntries(seed.users.map((u) => [u.email, u.password])),
    temporary: seed.users.filter((u) => u.temporary).map((u) => u.email),
    awaitingNewPassword: null,
    resetCodes: {},
    session: null,
    sessionId: null,
    sessions: Object.fromEntries(
      seed.users.map((u) => [
        u.email,
        (u.otherSessions ?? []).map((s, i) => ({
          id: `${u.email}-session-${i}`,
          device: s.device,
          country: s.country,
          lastUsedAt: minutesAgo(s.lastUsedMinutesAgo),
        })),
      ]),
    ),
    passwordChangedAt: Object.fromEntries(
      seed.users.flatMap((u) =>
        u.passwordChangedDaysAgo === undefined
          ? []
          : [[u.email, minutesAgo(u.passwordChangedDaysAgo * 24 * 60)]],
      ),
    ),
    pendingEmail: null,
    outbox: [],
    institutions: [...seed.institutions],
    connections: Object.fromEntries(
      seed.users.map((u) => [
        u.email,
        (u.connections ?? []).map((c, i): StoredConnection => ({
          id: c.id,
          institution: "demo",
          name: c.name,
          ...seedStatus(c, now),
          challenge:
            c.status.kind === "awaitingChallenge"
              ? c.status.challenge
              : undefined,
          lastSucceededAt:
            c.syncedMinutesAgo === undefined
              ? null
              : minutesAgo(c.syncedMinutesAgo),
          // A minute apart, as the automatic Sync Times are.
          nextSyncAt:
            c.status.kind === "paused" ? null : minutesAgo(-(23 * 60 + 30 + i)),
          syncTime: null,
        })),
      ]),
    ),
    requests: {},
    accounts: Object.fromEntries(
      seed.users.map((u) => [
        u.email,
        accounts.filter((a) => a.email === u.email).map((a) => a.account),
      ]),
    ),
    transactions: Object.fromEntries(
      accounts.map((a) => [a.account.id, a.transactions]),
    ),
    emailOff: [],
    push: { permission: "default", asked: 0, subscribed: false },
  };
}

const parse = (stored: string | undefined | null) =>
  stored ? (JSON.parse(stored) as MemoryState) : null;

export const load = (seed: Seed): MemoryState =>
  parse(sessionStorage.getItem(MEMORY_KEY)) ?? initialState(seed);

const save = (state: MemoryState) =>
  sessionStorage.setItem(MEMORY_KEY, JSON.stringify(state));

/** Runs `step` on the stored state and stores what it leaves. */
export function update<T>(seed: Seed, step: (state: MemoryState) => T): T {
  const state = load(seed);
  const result = step(state);
  save(state);
  return result;
}

/** For e2e tests: the code in the last email sent to `to`, from a copy of the page's sessionStorage. */
export const emailedCode = (
  storage: Record<string, string>,
  to: string,
): string | undefined =>
  parse(storage[MEMORY_KEY])?.outbox.findLast((mail) => mail.to === to)?.code;
