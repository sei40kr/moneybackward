import {
  type AccountId,
  type Challenge,
  type ChallengeAnswer,
  type ChallengeId,
  type Connection,
  type Credentials,
  type DateRange,
  debitWindow,
  failSync,
  type Institution,
  isExpired,
  type RememberedDevice,
  type Result,
  notificationFor,
  isScheduled,
  newChallenge,
  passChallenge,
  raiseChallenge,
  readFrom,
  recordLines,
  recordStatements,
  succeedSync,
  type SyncFailure,
  type TimeOfDay,
  type TransactionId,
} from "@moneybackward/domain";
import type {
  ChallengeAnswers,
  ChallengeImage,
  ChallengeImages,
  ConnectionChanges,
} from "./challenges";
import type { Connections } from "./connections";
import type { CredentialsOwner } from "./credentials";
import { type Notifier, notifyAll } from "./notifications";
import { matchOffsetsAround } from "./offsets";
import type {
  Accounts,
  Balances,
  Offsets,
  Statements,
  Transactions,
} from "./records";
import type {
  Answer,
  AnswerTo,
  ChallengeQuestion,
  ScrapedAccount,
  Scraper,
} from "./scraper";

/** Opens a Connection's stored Credentials. Only the sync can: KMS refuses every other role. */
export interface CredentialsOpener {
  open(owner: CredentialsOwner): Promise<Credentials>;
}

/**
 * Each Connection's Remembered Device, sealed as its Credentials are, bound to them and kept with
 * them, so new Credentials or the Connection's deletion drop it (docs/adr/0018). Only the sync
 * keeps, opens or drops one.
 */
export interface RememberedDevices {
  /** The device kept for the Connection, or undefined. Throws when it cannot be read or opened. */
  recall(owner: CredentialsOwner): Promise<RememberedDevice | undefined>;
  /**
   * Keeps `device` for the Connection in place of any before, while the run `runId` still holds
   * the Connection's lease, unexpired: no new Credentials can have come since it opened them.
   * Throws when it cannot, as for a device too large to store.
   */
  remember(
    owner: CredentialsOwner,
    runId: string,
    device: RememberedDevice,
  ): Promise<void>;
  /** Drops the Connection's device, while the run `runId` still holds its lease, unexpired. */
  forget(owner: CredentialsOwner, runId: string): Promise<void>;
}

/**
 * Failures a Remembered Device may cause when they come before sign-in, as a stale session that
 * leads to a page the Scraper does not know. Rejected Credentials, a Challenge left unanswered or
 * an Institution that is down are no fault of the device.
 */
const DEVICE_MAY_FAIL: readonly SyncFailure[] = [
  "siteChanged",
  "internalError",
];

/**
 * Stands in for an Institution's key for an Account, often an account number, so the key is never
 * stored: an HMAC under a secret only the sync can use. The same key always gives the same MAC.
 */
export interface InstitutionKeyMacs {
  mac(key: string): Promise<string>;
}

/** Starts a manual sync of one Connection in the background, without waiting for it. */
export interface SyncStarter {
  start(owner: CredentialsOwner): Promise<void>;
}

/** Each Connection's schedule, which starts a sync of it every day. */
export interface SyncSchedules {
  /**
   * Makes sure the Connection has a schedule, creating one that starts a sync daily at `at`. One
   * that exists keeps its time. Doing it again changes nothing.
   */
  schedule(owner: CredentialsOwner, at: TimeOfDay): Promise<void>;
  /** Moves the Connection's schedule to `at`, creating it if it has none. */
  reschedule(owner: CredentialsOwner, at: TimeOfDay): Promise<void>;
  /** Deletes the Connection's schedule. Doing it again changes nothing. */
  unschedule(owner: CredentialsOwner): Promise<void>;
}

/** What started a sync: the Connection's schedule, or the User (the first sync included). */
export type SyncTrigger = "scheduled" | "manual";

export type SyncDeps = {
  connections: Connections;
  credentials: CredentialsOpener;
  devices: RememberedDevices;
  scraperFor: (institution: Institution) => Scraper;
  accounts: Accounts;
  keyMacs: InstitutionKeyMacs;
  balances: Balances;
  transactions: Transactions;
  statements: Statements;
  offsets: Offsets;
  newAccountId: () => AccountId;
  newTransactionId: () => TransactionId;
  answers: ChallengeAnswers;
  images: Pick<ChallengeImages, "put">;
  changes: ConnectionChanges;
  newChallengeId: () => ChallengeId;
  now: () => Date;
  /** Resolves once `ms` pass: how the sync waits between looks for the User's answer. */
  pause: (ms: number) => Promise<void>;
  notifiers: readonly Notifier[];
};

/** One run of a sync. */
export type SyncRun = {
  /** Unique to the run; it holds the Connection's lease. */
  id: string;
  /** When the run stops and records its failure, ahead of the runtime's own limit. */
  deadline: Date;
  trigger: SyncTrigger;
};

/** A lease outlives its run's deadline by this, so no other sync starts while the run could still write. */
const LEASE_PAST_DEADLINE_MS = 2 * 60 * 1000;

/**
 * A Challenge's answer window ends at least this long before the run's deadline, so the sync can
 * go on with the answer: enter it, then read and store every Account.
 */
const AFTER_ANSWER_MS = 2 * 60 * 1000;

/** A Challenge with less time left than this to answer it is not worth showing the User. */
const MIN_ANSWER_WINDOW_MS = 60_000;

/** How often a sync looks for the User's answer to a Challenge. */
const ANSWER_POLL_MS = 2_000;

/** How many looks for an answer pass between checks that the sync still holds its lease. */
const POLLS_PER_LEASE_CHECK = 5;

/**
 * How long past a Challenge's expiry the sync looks for its answer one last time. The Screen API
 * takes an answer until the Challenge expires by its own clock, and storing it takes a moment, so
 * one taken just in time can land after the sync's last look within the window.
 */
const LATE_ANSWER_GRACE_MS = 5_000;

/**
 * How many looks in a row may fail to renew an approval's QR code before the sync stops waiting,
 * as when the Answer Window ends: about 10 seconds of a page that does not answer.
 */
const QR_CODE_FAILURES_TO_GIVE_UP = 5;

/**
 * Signs in to the Connection's Institution, stores what it read, and matches Offsets anew around
 * it (docs/adr/0014). Running it again with the same
 * clock converges to the same stored state. A scheduled run of a paused Connection signs in nowhere
 * and changes nothing. Returns the Connection as it ends, "busy" when another sync of it is
 * running, or undefined when it no longer exists. Any other failure, the deadline included,
 * leaves the Connection failing as internalError, then throws.
 */
export async function syncConnection(
  deps: SyncDeps,
  owner: CredentialsOwner,
  run: SyncRun,
): Promise<Connection | "busy" | undefined> {
  // Keys this sync's Balances, so a rerun of it puts the same ones again.
  const at = deps.now();
  const lease = {
    token: run.id,
    expiresAt: new Date(run.deadline.getTime() + LEASE_PAST_DEADLINE_MS),
  };
  const connection = await deps.connections.startSync(
    owner.userId,
    owner.connectionId,
    lease,
    at,
  );
  if (connection === undefined || connection === "busy") return connection;
  if (run.trigger === "scheduled" && !isScheduled(connection)) {
    return (await deps.connections.endSync(connection, run.id))
      ? connection
      : undefined;
  }
  // Open screens read the Connection again and show it syncing.
  await publish(deps, connection);

  let ended: Connection;
  // The Connection as the sync stands; a Challenge changes it, and lifts a pause.
  const progress = { connection };
  const abort = new AbortController();
  try {
    ended = await beforeDeadline(
      read(deps, progress, run, at, abort.signal),
      run.deadline.getTime() - at.getTime(),
      abort,
    );
  } catch (error) {
    // Thrown on so it reaches the logs, and not masked if recording it fails too. internalError
    // never notifies.
    await endSync(
      deps,
      failSync(progress.connection, "internalError"),
      run.id,
    ).catch((recording: unknown) => {
      console.error("The failed sync was not recorded", recording);
    });
    throw error;
  }
  const { connection: told, notification } = notificationFor(
    progress.connection.status,
    ended,
  );
  // Removed while the sync ran: what it wrote goes when the User's data is deleted.
  if (!(await endSync(deps, told, run.id))) return undefined;
  await notifyAll(deps.notifiers, notification);
  return told;
}

async function endSync(deps: SyncDeps, connection: Connection, token: string) {
  const saved = await deps.connections.endSync(connection, token);
  if (saved) await publish(deps, connection);
  return saved;
}

async function saveSyncStatus(
  deps: SyncDeps,
  connection: Connection,
  token: string,
) {
  const saved = await deps.connections.saveSyncStatus(connection, token);
  if (saved) await publish(deps, connection);
  return saved;
}

/** A screen that misses the change sees it the next time it lists the Connections. */
async function publish(deps: SyncDeps, connection: Connection) {
  await deps.changes.publish(connection).catch((error: unknown) => {
    console.error("The Connection's change was not published", error);
  });
}

/** Reads the Institution and stores what it reported. Returns the Connection as the sync ends it. */
async function read(
  deps: SyncDeps,
  progress: { connection: Connection },
  run: SyncRun,
  at: Date,
  signal: AbortSignal,
): Promise<Connection> {
  const { userId, id: connectionId, institution } = progress.connection;
  const owner = { userId, connectionId };
  const credentials = await deps.credentials.open(owner);
  const answer: Answer = async <Q extends ChallengeQuestion>(question: Q) => {
    const now = deps.now();
    const challenge = newChallenge(
      deps.newChallengeId(),
      question.kind === "approval"
        ? {
            kind: question.kind,
            hint: question.hint,
            qrCode: question.readQrCode !== undefined,
          }
        : question.kind === "captcha"
          ? { kind: question.kind, hint: question.hint }
          : question,
      now,
      new Date(run.deadline.getTime() - AFTER_ANSWER_MS),
    );
    // Too late in the run for the User to answer: the next sync asks again.
    if (challenge.expiresAt.getTime() - now.getTime() < MIN_ANSWER_WINDOW_MS) {
      return undefined;
    }
    const readQrCode =
      question.kind === "approval" ? question.readQrCode : undefined;
    const first =
      question.kind === "captcha" ? question.image : await readQrCode?.();
    // Expired before the User could see it: the next sync asks again.
    if (first === "expired") return undefined;
    let shown = first;
    if (shown) await deps.images.put(owner, challenge, shown);
    signal.throwIfAborted();
    const waiting = raiseChallenge(progress.connection, challenge);
    // The lease is lost, so no screen would show the Challenge.
    if (!(await saveSyncStatus(deps, waiting, run.id))) return undefined;
    // At once: the Answer Window is short.
    await notifyAll(
      deps.notifiers,
      notificationFor(progress.connection.status, waiting).notification,
    );
    progress.connection = waiting;
    // An approval's QR code may expire and be replaced while the User has yet to scan it. Only a
    // code whose bytes changed is stored and shown, as the next generation of the Challenge's image.
    let generation = challenge.imageGeneration;
    let failures = 0;
    const refresh =
      readQrCode &&
      (async () => {
        let read: ChallengeImage;
        const renewed = { ...challenge, imageGeneration: generation + 1 };
        try {
          const latest = await readQrCode();
          if (latest === "expired") return false;
          read = latest;
          if (shown && sameImage(shown, read)) {
            failures = 0;
            return true;
          }
          signal.throwIfAborted();
          await deps.images.put(owner, renewed, read);
        } catch {
          signal.throwIfAborted();
          // Not the error: a browser's can quote the page, and the code's data: URL signs in.
          console.error("The approval's QR code was not renewed");
          // The User may have scanned the code shown, so it stays shown for a while yet.
          return ++failures < QR_CODE_FAILURES_TO_GIVE_UP;
        }
        failures = 0;
        // Saved once the image is, so whoever reads the new generation can load it. Saving
        // publishes the change, and the screen reads the Connection again for the new URL.
        const shownAnew = raiseChallenge(progress.connection, renewed);
        if (!(await saveSyncStatus(deps, shownAnew, run.id))) return true;
        progress.connection = shownAnew;
        generation = renewed.imageGeneration;
        shown = read;
        return true;
      });
    const given = await answerOf(deps, owner, challenge, run, signal, refresh);
    if (given === undefined || given.kind === "skipped") return undefined;
    progress.connection = passChallenge(progress.connection);
    await saveSyncStatus(deps, progress.connection, run.id);
    // The Screen API took only the answer the Challenge's kind takes (takesAnswer).
    return (given.kind === "approved" ? true : given.text) as AnswerTo<Q>;
  };
  // Neither a device unreadable nor one not kept fails the sync: it only signs in as a stranger.
  // Not the error: one can quote what it failed to read.
  const remembered = await deps.devices.recall(owner).catch(() => {
    console.error("The Remembered Device was unreadable and is dropped");
    return undefined;
  });
  // The Scraper keeps a device once signed in (DeviceMemory.remember).
  let signedIn = false;
  const remember = async (device: RememberedDevice) => {
    signedIn = true;
    // Saves the calls to KMS; the write itself holds only while the run holds the lease.
    if (signal.aborted) return;
    await deps.devices.remember(owner, run.id, device).catch(() => {
      console.error("The Remembered Device was not kept");
    });
  };
  /** The next sync signs in without a device that may have kept this one from signing in. */
  const forgetIfBeforeSignIn = async () => {
    if (remembered === undefined || signedIn) return;
    await deps.devices.forget(owner, run.id).catch(() => {
      console.error("The Remembered Device was not dropped");
    });
  };
  const known = await deps.accounts.ofConnection(userId, connectionId);
  const [oldestPendingOn] = (
    await Promise.all(
      known.map(({ id }) => deps.transactions.oldestPendingOn(userId, id)),
    )
  )
    .filter((day) => day !== undefined)
    .sort();
  let scraped: Result<ScrapedAccount[], SyncFailure>;
  try {
    scraped = await deps
      .scraperFor(institution)
      .scrape(
        credentials,
        answer,
        { remembered, remember },
        readFrom(progress.connection, oldestPendingOn),
      );
  } catch (error) {
    await forgetIfBeforeSignIn();
    throw error;
  }
  if (!scraped.ok) {
    if (DEVICE_MAY_FAIL.includes(scraped.error)) await forgetIfBeforeSignIn();
    return failSync(progress.connection, scraped.error);
  }

  // A Scraper bug, which would store the two Accounts as one.
  if (
    new Set(scraped.value.map(({ key }) => key)).size < scraped.value.length
  ) {
    throw new Error("The Scraper read two Accounts under one key");
  }
  // The days whose Offsets what the sync stores can change.
  const touched: DateRange[] = [];
  for (const found of scraped.value) {
    const institutionKeyMac = await deps.keyMacs.mac(found.key);
    const id =
      known.find((account) => account.institutionKeyMac === institutionKeyMac)
        ?.id ?? deps.newAccountId();
    // Once past the deadline, a run that goes on in the background writes nothing more.
    signal.throwIfAborted();
    await deps.accounts.save(userId, {
      id,
      connectionId,
      institutionKeyMac,
      kind: found.kind,
      name: found.name,
    });
    const recorded = recordLines({
      accountId: id,
      existing: await deps.transactions.inPeriod(userId, id, found.period),
      period: found.period,
      lines: found.lines,
      newId: deps.newTransactionId,
      now: at,
    });
    await deps.transactions.save(userId, recorded, signal);
    if (found.kind === "bank") touched.push(found.period);
    if (found.statements) {
      const existing = await deps.statements.ofAccount(userId, id);
      const { saved, removed } = recordStatements({
        accountId: id,
        existing,
        period: found.statements.period,
        lines: found.statements.lines,
      });
      const replaced = existing.filter((before) =>
        saved.some((after) => after.month === before.month),
      );
      await deps.statements.save(userId, saved, signal);
      await deps.statements.remove(userId, removed, signal);
      touched.push(
        ...[...found.statements.lines, ...removed, ...replaced].map(
          debitWindow,
        ),
      );
    }
    signal.throwIfAborted();
    if (found.balance !== undefined) {
      await deps.balances.record(userId, {
        accountId: id,
        amount: found.balance,
        recordedAt: at,
      });
    }
  }
  if (touched.length > 0) {
    await matchOffsetsAround(deps, userId, touched, signal).catch(
      (error: unknown) => {
        signal.throwIfAborted();
        // What the sync read is stored; the next sync of either side matches again.
        console.error("Offsets were not matched", error);
      },
    );
  }
  return succeedSync(progress.connection, at);
}

/**
 * Looks for the User's answer to the Challenge until one comes or the Challenge expires. Stops
 * early once the Connection is gone or the sync lost its lease, as nothing it read could be saved.
 */
async function answerOf(
  deps: SyncDeps,
  owner: CredentialsOwner,
  challenge: Challenge,
  run: SyncRun,
  signal: AbortSignal,
  /** Runs between looks, while no answer has come; false stops the wait, as expiry does. */
  refresh?: () => Promise<boolean>,
): Promise<ChallengeAnswer | undefined> {
  for (let polls = 1; !isExpired(challenge, deps.now()); polls++) {
    signal.throwIfAborted();
    const given = await deps.answers.take(owner, challenge.id);
    if (given) return given;
    if (
      polls % POLLS_PER_LEASE_CHECK === 0 &&
      !(await holdsLease(deps, owner, run))
    ) {
      return undefined;
    }
    if (refresh && !(await refresh())) break;
    await deps.pause(ANSWER_POLL_MS);
  }
  await deps.pause(LATE_ANSWER_GRACE_MS);
  signal.throwIfAborted();
  return deps.answers.take(owner, challenge.id);
}

const sameImage = (a: ChallengeImage, b: ChallengeImage) =>
  a.contentType === b.contentType &&
  a.bytes.length === b.bytes.length &&
  a.bytes.every((byte, i) => byte === b.bytes[i]);

async function holdsLease(
  deps: SyncDeps,
  owner: CredentialsOwner,
  run: SyncRun,
): Promise<boolean> {
  const found = await deps.connections.findWithLease(
    owner.userId,
    owner.connectionId,
  );
  return found?.lease?.token === run.id;
}

/** Settles as `work` does, or rejects once `ms` pass and aborts it. */
async function beforeDeadline<T>(
  work: Promise<T>,
  ms: number,
  abort: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error("The sync ran out of time"));
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
