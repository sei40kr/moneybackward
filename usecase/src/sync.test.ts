import {
  type AccountId,
  type CalendarDate,
  type ChallengeAnswer,
  type ChallengeId,
  type ConnectionId,
  type Credentials,
  failSync,
  newConnection,
  ok,
  type Result,
  type SyncFailure,
  type TransactionId,
  type TransactionLine,
  type RememberedDevice,
  type UserId,
  type Yen,
  err,
} from "@moneybackward/domain";
import { describe, expect, it, vi } from "vitest";
import {
  MemoryBalances,
  MemoryChallengeAnswers,
  MemoryChallengeImages,
  MemoryConnectionChanges,
  MemoryConnections,
  MemoryCredentialsOpener,
  MemoryRememberedDevices,
  MemoryNotifier,
  memoryKeyMacs,
  memoryRecords,
} from "./memory";
import type { ChallengeImage } from "./challenges";
import type { ChallengeQuestion, ScrapedAccount, Scraper } from "./scraper";
import { answerChallenge } from "./challenges";
import { NOTIFY_LIMIT_MS } from "./notifications";
import { type SyncTrigger, syncConnection } from "./sync";

const userId = "u1" as UserId;
const connectionId = "c1" as ConnectionId;
const owner = { userId, connectionId };
const day = (text: string) => text as CalendarDate;
const line = (
  usedOn: string,
  amount: number,
  status: TransactionLine["status"] = { kind: "posted", postedOn: undefined },
): TransactionLine => ({
  usedOn: day(usedOn),
  amount: amount as Yen,
  description: `${amount}`,
  status,
});

/** What memoryKeyMacs gives for the key `account` gives. */
const KEY_MAC = "mac:0001234";

const account = (lines: TransactionLine[]): ScrapedAccount => ({
  key: "0001234",
  kind: "bank",
  name: "普通預金",
  balance: 100_000 as Yen,
  period: { from: day("2026-03-01"), to: day("2026-03-31") },
  lines,
});

/**
 * Reports what it is given, after asking `question` when there is one; then only once the User
 * answers it, as an Institution goes on only with an answer.
 */
function scraper(
  result: Result<ScrapedAccount[], SyncFailure>,
  question?: ChallengeQuestion,
) {
  const seen: {
    credentials?: Credentials;
    answer?: string | true;
    readFrom?: CalendarDate;
  } = {};
  const instance: Scraper = {
    async scrape(credentials, answer, _, readFrom) {
      seen.credentials = credentials;
      seen.readFrom = readFrom;
      if (question) {
        seen.answer = await answer(question);
        if (seen.answer === undefined) return err("challengeUnanswered");
      }
      return result;
    },
  };
  return { instance, seen };
}

function setup(
  result: Result<ScrapedAccount[], SyncFailure>,
  question?: ChallengeQuestion,
) {
  const connections = new MemoryConnections();
  connections.saved.set(`${userId}/${connectionId}`, {
    connection: newConnection(connectionId, userId, "demo", "給与口座"),
    credentials: {
      ciphertext: new Uint8Array(),
      iv: new Uint8Array(),
      tag: new Uint8Array(),
      encryptedDataKey: new Uint8Array(),
    },
  });
  const credentials = new MemoryCredentialsOpener();
  credentials.stored.set(`${userId}/${connectionId}`, {
    loginId: "taro",
    password: "pw",
  } as unknown as Credentials);
  const scraped = scraper(result, question);
  let now = new Date("2026-03-31T10:00:00.000Z");
  let next = 0;
  let runs = 0;
  let challenges = 0;
  let accountIds = 0;
  /** Runs at each pause, as the User would act while the sync waits. */
  let whilePaused: () => unknown = () => {};
  const deps = {
    connections,
    credentials,
    devices: new MemoryRememberedDevices(),
    scraperFor: () => scraped.instance,
    ...memoryRecords(),
    keyMacs: memoryKeyMacs,
    balances: new MemoryBalances(),
    newAccountId: () => `a${accountIds++}` as AccountId,
    newTransactionId: () => `t${next++}` as TransactionId,
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    changes: new MemoryConnectionChanges(),
    newChallengeId: () => `ch${challenges++}` as ChallengeId,
    now: () => now,
    pause: async (ms: number) => {
      now = new Date(now.getTime() + ms);
      await whilePaused();
    },
    notifier: new MemoryNotifier(),
    notifiers: [] as MemoryNotifier[],
  };
  deps.notifiers.push(deps.notifier);
  const connectionNow = async () => {
    const found = await connections.find(userId, connectionId);
    if (!found) throw new Error("no Connection");
    return found;
  };
  return {
    deps,
    seen: scraped.seen,
    whilePaused: (act: () => unknown) => {
      whilePaused = act;
    },
    /** Gives the answer to the Challenge the Connection waits on now, as the Screen API would. */
    give: async (answer: ChallengeAnswer) => {
      const { status } = await connectionNow();
      if (status.kind !== "awaitingChallenge") throw new Error("no Challenge");
      return deps.answers.give(owner, status.challenge, answer);
    },
    sync: (deadlineMs = 60_000, trigger: SyncTrigger = "manual") =>
      syncConnection(deps, owner, {
        id: `run-${runs++}`,
        deadline: new Date(now.getTime() + deadlineMs),
        trigger,
      }),
    setNow: (date: Date) => {
      now = date;
    },
    now: () => now,
    stored: () => ({
      connections: [...connections.saved.values()].map((s) => s.connection),
      accounts: [...deps.accounts.saved.values()],
      balances: [...deps.balances.recorded.values()],
      transactions: [...deps.transactions.saved.values()],
    }),
  };
}

describe("syncing a Connection", () => {
  const lines = [
    line("2026-03-02", -500),
    line("2026-03-02", -500),
    line("2026-03-30", -1200, { kind: "pending" }),
  ];

  it("stores its Account, a Balance and its Transactions, and marks it synced", async () => {
    const { sync, stored, seen } = setup(ok([account(lines)]));
    const synced = await sync();

    const at = new Date("2026-03-31T10:00:00.000Z");
    expect(seen.credentials).toEqual({ loginId: "taro", password: "pw" });
    expect(synced).toMatchObject({
      status: { kind: "healthy" },
      lastSucceededAt: at,
    });
    const { accounts, balances, transactions, connections } = stored();
    expect(connections).toEqual([synced]);
    expect(accounts).toEqual([
      {
        id: "a0",
        connectionId,
        institutionKeyMac: KEY_MAC,
        kind: "bank",
        name: "普通預金",
      },
    ]);
    expect(balances).toEqual([
      { accountId: "a0", amount: 100_000, recordedAt: at },
    ]);
    expect(
      transactions.map((t) => [
        t.accountId,
        t.status.kind,
        t.revisions[0].amount,
      ]),
    ).toEqual([
      ["a0", "posted", -500],
      ["a0", "posted", -500],
      ["a0", "pending", -1200],
    ]);
  });

  it("converges to the same stored state when the same sync runs again", async () => {
    const { sync, stored } = setup(ok([account(lines)]));
    await sync();
    const first = stored();
    await sync();
    expect(stored()).toEqual(first);
  });

  it("mints an Account's ID the first time it is found, and keeps it at later syncs", async () => {
    const other = { ...account([]), key: "0005678", name: "定期預金" };
    const { deps, sync, stored } = setup(ok([account(lines), other]));
    // The same key under another Connection is another Account.
    await deps.accounts.save(userId, {
      id: "elsewhere" as AccountId,
      connectionId: "c2" as ConnectionId,
      institutionKeyMac: KEY_MAC,
      kind: "bank",
      name: "普通預金",
    });
    await sync();
    await sync();
    expect(
      stored()
        .accounts.filter((a) => a.connectionId === connectionId)
        .map((a) => [a.id, a.name]),
    ).toEqual([
      ["a0", "普通預金"],
      ["a1", "定期預金"],
    ]);
  });

  it("fails as internalError and stores nothing when two Accounts share a key", async () => {
    const twin = { ...account([]), name: "定期預金" };
    const { sync, stored } = setup(ok([account(lines), twin]));
    await expect(sync()).rejects.toThrow("two Accounts under one key");
    const { accounts, balances, transactions, connections } = stored();
    expect([accounts, balances, transactions]).toEqual([[], [], []]);
    expect(connections).toMatchObject([
      { status: { kind: "failing", reason: "internalError" } },
    ]);
  });

  it("records one more Balance and no new Transaction at a later sync", async () => {
    const { sync, stored, setNow } = setup(ok([account(lines)]));
    await sync();
    setNow(new Date("2026-03-31T11:00:00.000Z"));
    await sync();
    const { balances, transactions } = stored();
    expect(balances.map((b) => b.recordedAt.toISOString())).toEqual([
      "2026-03-31T10:00:00.000Z",
      "2026-03-31T11:00:00.000Z",
    ]);
    expect(transactions).toHaveLength(3);
  });

  it("records no Balance for an Account read without one", async () => {
    const { balance: _, ...unbalanced } = account(lines);
    const { sync, stored } = setup(ok([unbalanced]));
    await sync();
    const { accounts, balances, transactions } = stored();
    expect([accounts.length, balances, transactions.length]).toEqual([
      1,
      [],
      3,
    ]);
  });

  it.each([
    [
      "institutionUnavailable",
      { kind: "failing", reason: "institutionUnavailable" },
    ],
    ["credentialsRejected", { kind: "paused", reason: "credentialsRejected" }],
  ] as const)(
    "marks a %s failure and stores nothing",
    async (failure, status) => {
      const { sync, stored } = setup(err(failure));
      expect(await sync()).toMatchObject({
        status,
        lastSucceededAt: undefined,
      });
      const { accounts, balances, transactions } = stored();
      expect([accounts, balances, transactions]).toEqual([[], [], []]);
    },
  );

  it("does nothing for a Connection that no longer exists", async () => {
    const { deps, stored, sync } = setup(ok([account(lines)]));
    deps.connections.saved.clear();
    expect(await sync()).toBeUndefined();
    expect(stored().accounts).toEqual([]);
  });

  it("does nothing while another sync of the Connection holds its lease", async () => {
    const { deps, sync, seen, stored } = setup(ok([account(lines)]));
    const key = `${userId}/${connectionId}`;
    deps.connections.leases.set(key, {
      token: "other",
      expiresAt: new Date("2026-03-31T10:00:00.001Z"),
    });
    expect(await sync()).toBe("busy");
    expect(seen.credentials).toBeUndefined();
    expect(stored().accounts).toEqual([]);
    expect(deps.connections.leases.get(key)?.token).toBe("other");
  });

  it("takes over a lease that expired, as a sync that died leaves it", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    deps.connections.leases.set(`${userId}/${connectionId}`, {
      token: "dead",
      expiresAt: new Date("2026-03-31T10:00:00.000Z"),
    });
    expect(await sync()).toMatchObject({ status: { kind: "healthy" } });
    expect(deps.connections.leases.size).toBe(0);
  });

  it("marks an unexpected failure as internalError, and still throws it", async () => {
    const { deps, sync, stored } = setup(ok([account(lines)]));
    deps.credentials.open = async () => {
      throw new Error("AccessDeniedException");
    };
    await expect(sync()).rejects.toThrow("AccessDeniedException");
    expect(stored().connections).toMatchObject([
      { status: { kind: "failing", reason: "internalError" } },
    ]);
    expect(deps.connections.leases.size).toBe(0);
  });

  it("throws the failure itself when recording it fails too", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    deps.credentials.open = async () => {
      throw new Error("AccessDeniedException");
    };
    deps.connections.endSync = async () => {
      throw new Error("ProvisionedThroughputExceededException");
    };
    await expect(sync()).rejects.toThrow("AccessDeniedException");
  });

  it("stops at the deadline, marks it internalError and writes nothing after", async () => {
    let finish: (
      result: Result<ScrapedAccount[], SyncFailure>,
    ) => void = () => {};
    const { deps, sync, stored } = setup(ok([]));
    deps.scraperFor = () => ({
      scrape: () => new Promise((resolve) => (finish = resolve)),
    });
    await expect(sync(10)).rejects.toThrow("ran out of time");
    expect(stored().connections).toMatchObject([
      { status: { kind: "failing", reason: "internalError" } },
    ]);
    // The Scraper answers late, in a runtime the run left behind.
    finish(ok([account(lines)]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stored().accounts).toEqual([]);
  });

  it("changes only the status and lastSucceededAt, so a rename during the sync stays", async () => {
    const { deps, sync, stored } = setup(ok([account(lines)]));
    const open = deps.credentials.open.bind(deps.credentials);
    deps.credentials.open = async (owner) => {
      const key = `${userId}/${connectionId}`;
      const saved = deps.connections.saved.get(key);
      if (saved) {
        deps.connections.saved.set(key, {
          ...saved,
          connection: { ...saved.connection, name: "生活費" },
        });
      }
      return open(owner);
    };
    await sync();
    expect(stored().connections).toMatchObject([
      { name: "生活費", status: { kind: "healthy" } },
    ]);
  });

  it("ends as if there were no Connection when it is removed during the sync", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    const open = deps.credentials.open.bind(deps.credentials);
    deps.credentials.open = async (owner) => {
      deps.connections.saved.clear();
      return open(owner);
    };
    expect(await sync()).toBeUndefined();
  });

  /** Leaves the Connection as a sync that failed with `failure` would. */
  const failWith = (
    deps: ReturnType<typeof setup>["deps"],
    failure: SyncFailure,
  ) => {
    const key = `${userId}/${connectionId}`;
    const saved = deps.connections.saved.get(key);
    if (!saved) throw new Error("no Connection");
    const failed = failSync(saved.connection, failure);
    deps.connections.saved.set(key, { ...saved, connection: failed });
    return failed;
  };

  it("signs in nowhere and changes nothing when a paused Connection's schedule starts it", async () => {
    const { deps, sync, seen, stored } = setup(ok([account(lines)]));
    const paused = failWith(deps, "credentialsRejected");
    expect(await sync(60_000, "scheduled")).toEqual(paused);
    expect(seen.credentials).toBeUndefined();
    expect(stored()).toEqual({
      connections: [paused],
      accounts: [],
      balances: [],
      transactions: [],
    });
    expect(deps.connections.leases.size).toBe(0);
    expect(deps.changes.published).toEqual([]);
  });

  it("tells open screens when it starts, once it holds the lease, and again when it ends", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    // What a screen that reads the Connection on each change sees: syncing while the lease is held.
    const syncingWhenTold: boolean[] = [];
    const publish = deps.changes.publish.bind(deps.changes);
    deps.changes.publish = async (connection) => {
      const found = await deps.connections.findWithLease(userId, connectionId);
      syncingWhenTold.push(found?.lease !== undefined);
      await publish(connection);
    };
    await sync(60_000, "scheduled");
    expect(syncingWhenTold).toEqual([true, false]);
  });

  it("resumes a paused Connection when the User's sync succeeds", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    failWith(deps, "consentRequired");
    expect(await sync(60_000, "manual")).toMatchObject({
      status: { kind: "healthy" },
    });
  });

  it("runs on its schedule while the Connection is failing", async () => {
    const { deps, sync } = setup(ok([account(lines)]));
    failWith(deps, "siteChanged");
    expect(await sync(60_000, "scheduled")).toMatchObject({
      status: { kind: "healthy" },
    });
  });
});

describe("how far back a sync reads", () => {
  it("leaves the first sync to read as far back as the Institution keeps", async () => {
    const { sync, seen } = setup(ok([account([line("2026-03-02", -500)])]));
    await sync();
    expect(seen.readFrom).toBeUndefined();
  });

  it("reads a later sync from 31 days before the day in Japan the last one succeeded", async () => {
    const { sync, seen, setNow } = setup(
      ok([account([line("2026-03-02", -500)])]),
    );
    // 2026-04-01 in Japan.
    setNow(new Date("2026-03-31T16:00:00.000Z"));
    await sync();
    setNow(new Date("2026-04-02T00:00:00.000Z"));
    await sync();
    expect(seen.readFrom).toBe("2026-03-01");
  });

  it("reads a later sync back to the oldest line still pending, in any of the Connection's Accounts", async () => {
    const savings = {
      ...account([line("2026-01-20", -800, { kind: "pending" })]),
      key: "0005678",
      period: { from: day("2026-01-01"), to: day("2026-03-31") },
    };
    const { deps, sync, seen } = setup(
      ok([account([line("2026-03-30", -1200, { kind: "pending" })]), savings]),
    );
    // Another Connection's pending line is none of this sync's business.
    await deps.transactions.save(userId, [
      {
        id: "elsewhere" as TransactionId,
        accountId: "elsewhere" as AccountId,
        status: { kind: "pending" },
        revisions: [
          {
            usedOn: day("2025-12-01"),
            amount: -1 as Yen,
            description: "",
            recordedAt: new Date(0),
          },
        ],
      },
    ]);
    await sync();
    await sync();
    expect(seen.readFrom).toBe("2026-01-20");
  });
});

describe("a Challenge during a sync", () => {
  const otp: ChallengeQuestion = {
    kind: "oneTimePassword",
    hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
  };
  const key = `${userId}/${connectionId}/ch0/0`;
  /** The whole 15 minutes Lambda allows, less what the handler keeps back. */
  const RUN_MS = 14.5 * 60 * 1000;

  it("waits for the User's answer, goes on with it and stores what it read", async () => {
    const { sync, seen, give, whilePaused, deps, stored } = setup(
      ok([account([line("2026-03-02", -500)])]),
      otp,
    );
    let answered = false;
    whilePaused(() => {
      if (answered) return;
      answered = true;
      return give({ kind: "answered", text: "123456" });
    });

    expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
    expect(seen.answer).toBe("123456");
    expect(stored().accounts).toHaveLength(1);
    expect(deps.changes.published.map((c) => c.status)).toEqual([
      // Started: open screens show it syncing.
      { kind: "healthy" },
      {
        kind: "awaitingChallenge",
        challenge: {
          id: "ch0",
          kind: "oneTimePassword",
          hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
          imageGeneration: 0,
          expiresAt: new Date("2026-03-31T10:10:00.000Z"),
        },
      },
      // Answered: the sync goes on, and nothing needs the User.
      { kind: "healthy" },
      { kind: "healthy" },
    ]);
  });

  it("keeps the answer no longer than it takes to read it", async () => {
    const { sync, give, whilePaused, deps } = setup(ok([]), otp);
    let given = false;
    whilePaused(() => {
      if (given) return;
      given = true;
      return give({ kind: "answered", text: "123456" });
    });
    let left: unknown = "not looked";
    // The scraper has the answer once the sync took it out.
    deps.scraperFor = () => ({
      async scrape(_, answer) {
        expect(await answer(otp)).toBe("123456");
        left = await deps.answers.take(owner, "ch0" as ChallengeId);
        return ok([]);
      },
    });
    await sync(RUN_MS);
    expect(left).toBeUndefined();
  });

  it("ends as challengeUnanswered, waiting no longer, when the User skips it", async () => {
    const { sync, seen, give, whilePaused, now } = setup(
      ok([account([])]),
      otp,
    );
    whilePaused(() => give({ kind: "skipped" }));
    expect(await sync(RUN_MS)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
    expect(seen.answer).toBeUndefined();
    expect(now()).toEqual(new Date("2026-03-31T10:00:02.000Z"));
  });

  it("stops waiting when the answer window ends, and ends as challengeUnanswered", async () => {
    const { sync, seen, deps, now } = setup(ok([account([])]), otp);
    expect(await sync(RUN_MS)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
    expect(seen.answer).toBeUndefined();
    // The window, then a moment for an answer taken just in time to land.
    expect(now()).toEqual(new Date("2026-03-31T10:10:05.000Z"));
    expect(deps.changes.published.map((c) => c.status.kind)).toEqual([
      "healthy",
      "awaitingChallenge",
      "failing",
    ]);
  });

  it("goes on with an answer the Screen API took just before expiry but stored after the last look", async () => {
    const { sync, seen, whilePaused, deps, now } = setup(ok([]), otp);
    const expiry = new Date("2026-03-31T10:10:00.000Z");
    // The Screen API read its clock a moment before expiry; the answer lands once the window is over.
    const screen = { ...deps, now: () => new Date(expiry.getTime() - 1) };
    let accepted: unknown;
    whilePaused(async () => {
      if (now() > expiry && accepted === undefined) {
        accepted = await answerChallenge(screen, owner, "123456");
      }
    });
    expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
    expect(accepted).toMatchObject({ ok: true });
    expect(seen.answer).toBe("123456");
  });

  it("raises no Challenge when the run has too little time left to answer one", async () => {
    const image = { bytes: new Uint8Array([1]), contentType: "image/png" };
    const { sync, seen, deps } = setup(ok([]), {
      kind: "captcha",
      hint: undefined,
      image,
    });
    // The window would end 30 s from now, 2 minutes before the deadline.
    expect(await sync(2.5 * 60 * 1000)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
    expect(seen.answer).toBeUndefined();
    expect(deps.images.stored.size).toBe(0);
    expect(deps.changes.published.map((c) => c.status.kind)).toEqual([
      "healthy",
      "failing",
    ]);
  });

  it("stops waiting once the Connection is removed", async () => {
    const { sync, whilePaused, deps, now } = setup(ok([]), otp);
    whilePaused(() => deps.connections.saved.clear());
    expect(await sync(RUN_MS)).toBeUndefined();
    expect(now().getTime()).toBeLessThan(
      new Date("2026-03-31T10:01:00.000Z").getTime(),
    );
  });

  it("stops waiting once another sync took over the lease", async () => {
    const { sync, whilePaused, deps, now } = setup(ok([]), otp);
    whilePaused(() =>
      deps.connections.leases.set(`${userId}/${connectionId}`, {
        token: "other",
        expiresAt: new Date("2026-03-31T11:00:00.000Z"),
      }),
    );
    expect(await sync(RUN_MS)).toBeUndefined();
    expect(now().getTime()).toBeLessThan(
      new Date("2026-03-31T10:01:00.000Z").getTime(),
    );
  });

  it("ends the answer window early enough for the sync to go on with the answer", async () => {
    const { sync, deps } = setup(ok([]), otp);
    await sync(5 * 60 * 1000);
    expect(deps.changes.published[1]?.status).toMatchObject({
      challenge: { expiresAt: new Date("2026-03-31T10:03:00.000Z") },
    });
  });

  it("stores a CAPTCHA's image under the Challenge before showing it", async () => {
    const image = { bytes: new Uint8Array([1, 2]), contentType: "image/png" };
    const { sync, deps } = setup(ok([]), {
      kind: "captcha",
      hint: undefined,
      image,
    });
    let shownWithImage = false;
    deps.changes.publish = async () => {
      shownWithImage = deps.images.stored.get(key) === image;
    };
    await sync(RUN_MS);
    expect(shownWithImage).toBe(true);
  });

  it("stores and shows an approval's QR code only when it changes, each as a new generation of the one Challenge", async () => {
    const code = (n: number) => ({
      bytes: new Uint8Array([n]),
      contentType: "image/png",
    });
    let showing = 1;
    let reads = 0;
    let readsAfterAnswer = 0;
    let answered = false;
    const { sync, seen, give, whilePaused, deps, now } = setup(ok([]), {
      kind: "approval",
      hint: "アプリで承認してください。",
      readQrCode: async () => {
        reads++;
        if (answered) readsAfterAnswer++;
        // A fresh copy each time, as a browser reads it: equal bytes, never the same array.
        return code(showing);
      },
    });
    const start = now().getTime();
    whilePaused(async () => {
      // The Institution's code expires after 75 s, and the User approves after the second one.
      if (now().getTime() - start >= 75_000) showing = 2;
      if (now().getTime() - start >= 90_000 && !answered) {
        answered = true;
        await give({ kind: "approved" });
      }
    });
    const puts: string[] = [];
    const put = deps.images.put.bind(deps.images);
    deps.images.put = async (owner, challenge, image) => {
      puts.push(`${challenge.id}/${challenge.imageGeneration}`);
      await put(owner, challenge, image);
    };
    /** Each awaiting change as published, with whether its generation's image was there first. */
    const shown: unknown[] = [];
    const publish = deps.changes.publish.bind(deps.changes);
    deps.changes.publish = async (connection) => {
      const { status } = connection;
      shown.push(
        status.kind === "awaitingChallenge"
          ? [
              status.challenge.imageGeneration,
              deps.images.stored.get(
                `${userId}/${connectionId}/ch0/${status.challenge.imageGeneration}`,
              )?.bytes[0],
            ]
          : status.kind,
      );
      await publish(connection);
    };

    expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
    expect(seen.answer).toBe(true);
    // Read at every look for an answer, about 2 s apart, but written once per code.
    expect(reads).toBeGreaterThan(40);
    expect(readsAfterAnswer).toBe(0);
    expect(puts).toEqual(["ch0/0", "ch0/1"]);
    expect(shown).toEqual(["healthy", [0, 1], [1, 2], "healthy", "healthy"]);
    // The first code stays under its own generation: a URL signed for it never loads the second.
    expect(deps.images.stored.get(key)).toEqual(code(1));
  });

  describe("when renewing an approval's QR code fails", () => {
    const code = (n: number) => ({
      bytes: new Uint8Array([n]),
      contentType: "image/png",
    });
    /** An approval whose code is renewed after 75 s, which the User approves after 90 s unless told not to. */
    function renewing(
      read: (renewed: boolean) => Promise<ChallengeImage | "expired">,
      approves = true,
    ) {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      let renewed = false;
      const run = setup(ok([]), {
        kind: "approval",
        hint: undefined,
        readQrCode: () => read(renewed),
      });
      const start = run.now().getTime();
      let approved = false;
      run.whilePaused(async () => {
        if (run.now().getTime() - start >= 75_000) renewed = true;
        if (approves && run.now().getTime() - start >= 90_000 && !approved) {
          approved = true;
          await run.give({ kind: "approved" });
        }
      });
      return { ...run, errors };
    }

    it("keeps the code shown and goes on when a read fails once", async () => {
      let failed = false;
      const { sync, seen, deps, errors } = renewing(async (renewed) => {
        if (renewed && !failed) {
          failed = true;
          throw new Error(
            'Timeout: <img alt="QRコード" src="data:image/png;base64,TOKEN">',
          );
        }
        return code(renewed ? 2 : 1);
      });
      expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
      expect(seen.answer).toBe(true);
      expect([...deps.images.stored.keys()]).toEqual([
        key,
        `${userId}/${connectionId}/ch0/1`,
      ]);
      // A fixed message alone: the error quotes the page, and the page holds the code.
      expect(errors.mock.calls).toEqual([
        ["The approval's QR code was not renewed"],
      ]);
    });

    it("keeps the code shown and goes on when storing the new one fails once", async () => {
      const { sync, seen, deps, errors } = renewing(async (renewed) =>
        code(renewed ? 2 : 1),
      );
      const put = deps.images.put.bind(deps.images);
      let failed = false;
      deps.images.put = async (owner, challenge, image) => {
        if (challenge.imageGeneration === 1 && !failed) {
          failed = true;
          throw new Error("SlowDown");
        }
        await put(owner, challenge, image);
      };
      expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
      expect(seen.answer).toBe(true);
      expect(deps.images.stored.get(`${userId}/${connectionId}/ch0/1`)).toEqual(
        code(2),
      );
      expect(errors).toHaveBeenCalledTimes(1);
    });

    it("stops waiting after failures in a row, as when the Answer Window ends", async () => {
      const { sync, seen, now } = renewing(async (renewed) => {
        if (renewed) throw new Error("Target page has been closed");
        return code(1);
      }, false);
      expect(await sync(RUN_MS)).toMatchObject({
        status: { kind: "failing", reason: "challengeUnanswered" },
      });
      expect(seen.answer).toBeUndefined();
      // Five looks about 2 s apart past the renewal at 75 s, then the last look: not the 10 minutes.
      expect(
        now().getTime() - new Date("2026-03-31T10:00:00.000Z").getTime(),
      ).toBeLessThan(100_000);
    });
  });

  it("stops waiting at once when the code expires, unless the User approved it already", async () => {
    const { sync, seen, now } = (() => {
      const run = setup(ok([]), {
        kind: "approval",
        hint: undefined,
        readQrCode: async () =>
          run.now().getTime() - start >= 75_000
            ? "expired"
            : { bytes: new Uint8Array([1]), contentType: "image/png" },
      });
      const start = run.now().getTime();
      return run;
    })();
    expect(await sync(RUN_MS)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
    expect(seen.answer).toBeUndefined();
    // The next look past 75 s, about 2 s apart: not the 10 minutes.
    expect(
      now().getTime() - new Date("2026-03-31T10:00:00.000Z").getTime(),
    ).toBeLessThan(90_000);
  });

  it("ends the sync without a Challenge when the code expired before it is shown", async () => {
    const { sync, seen, deps } = setup(ok([]), {
      kind: "approval",
      hint: undefined,
      readQrCode: async () => "expired" as const,
    });
    expect(await sync(RUN_MS)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
    expect(seen.answer).toBeUndefined();
    expect(deps.images.stored.size).toBe(0);
  });

  it("stores no image for an approval its Institution's app is notified of", async () => {
    const { sync, seen, give, whilePaused, deps } = setup(ok([]), {
      kind: "approval",
      hint: undefined,
    });
    whilePaused(() => give({ kind: "approved" }));
    expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
    expect(seen.answer).toBe(true);
    expect(deps.images.stored.size).toBe(0);
    expect(deps.changes.published[1]?.status).toMatchObject({
      challenge: { kind: "approval", qrCode: false },
    });
  });

  it("lifts a pause once the sync gets past login to the Challenge", async () => {
    const { sync, deps } = setup(ok([]), otp);
    const saved = deps.connections.saved.get(`${userId}/${connectionId}`);
    if (!saved) throw new Error("no Connection");
    deps.connections.saved.set(`${userId}/${connectionId}`, {
      ...saved,
      connection: failSync(saved.connection, "consentRequired"),
    });
    expect(await sync(RUN_MS)).toMatchObject({
      status: { kind: "failing", reason: "challengeUnanswered" },
    });
  });

  it("keeps the pause lifted when the sync fails after the Challenge", async () => {
    const { sync, give, whilePaused, deps, stored } = setup(
      ok([account([])]),
      otp,
    );
    const saved = deps.connections.saved.get(`${userId}/${connectionId}`);
    if (!saved) throw new Error("no Connection");
    deps.connections.saved.set(`${userId}/${connectionId}`, {
      ...saved,
      connection: failSync(saved.connection, "consentRequired"),
    });
    whilePaused(() => give({ kind: "answered", text: "123456" }));
    deps.accounts.save = async () => {
      throw new Error("ProvisionedThroughputExceededException");
    };
    await expect(sync(RUN_MS)).rejects.toThrow("ProvisionedThroughput");
    expect(stored().connections).toMatchObject([
      { status: { kind: "failing", reason: "internalError" } },
    ]);
  });

  it("goes on when publishing a change fails", async () => {
    const { sync, give, whilePaused, deps } = setup(ok([]), otp);
    whilePaused(() => give({ kind: "answered", text: "123456" }));
    deps.changes.publish = async () => {
      throw new Error("AppSync is down");
    };
    expect(await sync(RUN_MS)).toMatchObject({ status: { kind: "healthy" } });
  });
});

describe("notifying the User", () => {
  const otp: ChallengeQuestion = { kind: "oneTimePassword", hint: undefined };
  const RUN_MS = 14.5 * 60 * 1000;
  const reasons = (deps: { notifier: MemoryNotifier }) =>
    deps.notifier.sent.map(({ about }) =>
      about.kind === "syncFailed" ? about.reason : about.kind,
    );

  it("tells them of a Challenge at once, before waiting for the answer", async () => {
    const { sync, give, whilePaused, deps } = setup(ok([]), otp);
    let heardBeforeAnswer = false;
    whilePaused(() => {
      heardBeforeAnswer = deps.notifier.sent.length === 1;
      return give({ kind: "answered", text: "123456" });
    });
    await sync(RUN_MS);
    expect(heardBeforeAnswer).toBe(true);
    expect(deps.notifier.sent).toEqual([
      {
        connection: {
          id: connectionId,
          userId,
          name: "給与口座",
          institution: "demo",
        },
        about: {
          kind: "challenge",
          challenge: expect.objectContaining({ id: "ch0" }),
        },
      },
    ]);
  });

  it("tells them of a failure once, however many runs repeat it", async () => {
    const { sync, deps } = setup(err("siteChanged"));
    await sync();
    await sync();
    expect(reasons(deps)).toEqual(["siteChanged"]);
  });

  it("tells them nothing of a recovery", async () => {
    const { sync, deps } = setup(err("credentialsRejected"));
    await sync();
    deps.scraperFor = () => ({ scrape: async () => ok([]) });
    expect(await sync()).toMatchObject({ status: { kind: "healthy" } });
    expect(reasons(deps)).toEqual(["credentialsRejected"]);
  });

  it("tells them of a failure once when runs that fail otherwise come between", async () => {
    const { sync, deps } = setup(err("siteChanged"));
    const failWith = (reason: SyncFailure) => {
      deps.scraperFor = () => ({ scrape: async () => err(reason) });
    };
    await sync();
    failWith("institutionUnavailable");
    await sync();
    failWith("siteChanged");
    await sync();
    expect(reasons(deps)).toEqual(["siteChanged"]);
  });

  it("tells them of a failure again after a success", async () => {
    const { sync, deps } = setup(err("siteChanged"));
    await sync();
    deps.scraperFor = () => ({ scrape: async () => ok([]) });
    await sync();
    deps.scraperFor = () => ({ scrape: async () => err("siteChanged") });
    await sync();
    expect(reasons(deps)).toEqual(["siteChanged", "siteChanged"]);
  });

  it("does not take a failure for new because a Challenge was answered on the way", async () => {
    const { sync, give, whilePaused, deps } = setup(err("siteChanged"), otp);
    whilePaused(() => give({ kind: "answered", text: "123456" }));
    await sync(RUN_MS);
    await sync(RUN_MS);
    expect(reasons(deps)).toEqual(["challenge", "siteChanged", "challenge"]);
  });

  it("tells them nothing of failures the next sync may get past", async () => {
    const { sync, deps } = setup(err("institutionUnavailable"));
    await sync();
    expect(deps.notifier.sent).toEqual([]);
  });

  it("tells them nothing of an error of its own, and still throws it", async () => {
    const { sync, deps } = setup(ok([account([])]));
    deps.accounts.save = async () => {
      throw new Error("ProvisionedThroughputExceededException");
    };
    await expect(sync()).rejects.toThrow("ProvisionedThroughput");
    expect(deps.notifier.sent).toEqual([]);
  });

  it("ends as it would have when a notifier fails", async () => {
    const { sync, deps } = setup(err("consentRequired"));
    deps.notifiers.unshift({
      notify: async () => {
        throw new Error("SES is down");
      },
    } as unknown as MemoryNotifier);
    expect(await sync()).toMatchObject({
      status: { kind: "paused", reason: "consentRequired" },
    });
    // The others still send.
    expect(reasons(deps)).toEqual(["consentRequired"]);
  });

  it("waits no longer than the limit for a notifier that hangs", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { sync, deps } = setup(err("siteChanged"));
      deps.notifiers.unshift({
        notify: () => new Promise(() => {}),
      } as unknown as MemoryNotifier);
      const synced = sync();
      await vi.advanceTimersByTimeAsync(NOTIFY_LIMIT_MS);
      await expect(synced).resolves.toMatchObject({
        status: { kind: "failing", reason: "siteChanged" },
      });
      expect(reasons(deps)).toEqual(["siteChanged"]);
      expect(logged).toHaveBeenCalledWith(
        "A notification was not sent",
        new Error("The notifier took too long"),
      );
    } finally {
      logged.mockRestore();
      vi.useRealTimers();
    }
  });

  it("tells them nothing when the Connection was removed during the sync", async () => {
    const { sync, deps } = setup(err("siteChanged"));
    deps.connections.endSync = async () => false;
    expect(await sync()).toBeUndefined();
    expect(deps.notifier.sent).toEqual([]);
  });
});

describe("the Connection's Remembered Device", () => {
  const device = (text: string) => text as RememberedDevice;
  /** Signs in, keeps `kept` from the device it is given, then reports `result` or throws `thrown`. */
  const signingIn = (
    deps: ReturnType<typeof setup>["deps"],
    then: () => Promise<Result<ScrapedAccount[], SyncFailure>>,
  ) => {
    const given: (RememberedDevice | undefined)[] = [];
    deps.scraperFor = () => ({
      async scrape(_, __, memory) {
        given.push(memory.remembered);
        await memory.remember(device(`after ${memory.remembered ?? "none"}`));
        return then();
      },
    });
    return given;
  };

  it("is handed to the Scraper, and what it keeps is handed to the next sync", async () => {
    const { sync, deps } = setup(ok([]));
    const given = signingIn(deps, async () => ok([account([])]));
    await sync();
    await sync();
    expect(given).toEqual([undefined, device("after none")]);
    expect(await deps.devices.recall(owner)).toBe(device("after after none"));
  });

  it.each([
    ["fails while reading", async () => err<SyncFailure>("siteChanged")],
    [
      "throws while reading",
      async (): Promise<never> => {
        throw new Error("the page broke");
      },
    ],
  ])("is kept when the sync signs in, then %s", async (_, then) => {
    const { sync, deps } = setup(ok([]));
    signingIn(deps, then);
    await sync().catch(() => {});
    expect(await deps.devices.recall(owner)).toBe(device("after none"));
  });

  it("is dropped, never failing the sync, when it cannot be read or opened", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { sync, deps } = setup(ok([]));
      const given = signingIn(deps, async () => ok([account([])]));
      deps.devices.recall = async () => {
        throw new Error("InvalidCiphertextException: s3cret");
      };
      expect(await sync()).toMatchObject({ status: { kind: "healthy" } });
      expect(given).toEqual([undefined]);
      expect(JSON.stringify(logged.mock.calls)).not.toContain("s3cret");
    } finally {
      logged.mockRestore();
    }
  });

  it("not kept never fails the sync", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { sync, deps } = setup(ok([]));
      signingIn(deps, async () => ok([account([])]));
      deps.devices.remember = async () => {
        throw new Error("ValidationException: s3cret");
      };
      expect(await sync()).toMatchObject({ status: { kind: "healthy" } });
      expect(JSON.stringify(logged.mock.calls)).not.toContain("s3cret");
    } finally {
      logged.mockRestore();
    }
  });

  it("is not kept by a run past its deadline", async () => {
    let late: () => void = () => {};
    const { deps, sync } = setup(ok([]));
    deps.scraperFor = () => ({
      async scrape(_, __, memory) {
        await new Promise<void>((resolve) => (late = resolve));
        await memory.remember(device("late"));
        return ok([]);
      },
    });
    await expect(sync(10)).rejects.toThrow("ran out of time");
    // The Scraper signs in late, in a runtime the run left behind.
    late();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await deps.devices.recall(owner)).toBeUndefined();
  });

  describe("when the sync fails before the Scraper signs in", () => {
    /** Fails as `then` does without signing in, the Connection keeping `device("kept")`. */
    const failing = async (
      then: () => Promise<Result<ScrapedAccount[], SyncFailure>>,
    ) => {
      const { sync, deps } = setup(ok([]));
      await deps.devices.remember(owner, "earlier", device("kept"));
      deps.scraperFor = () => ({ scrape: then });
      await sync().catch(() => {});
      return deps.devices.recall(owner);
    };

    it.each([
      ["siteChanged", async () => err<SyncFailure>("siteChanged")],
      ["internalError", async () => err<SyncFailure>("internalError")],
      [
        "a throw",
        async (): Promise<never> => {
          throw new Error("the page broke");
        },
      ],
    ])(
      "drops the device after %s, which it may have caused",
      async (_, then) => {
        expect(await failing(then)).toBeUndefined();
      },
    );

    it.each([
      "credentialsRejected",
      "consentRequired",
      "challengeUnanswered",
      "institutionUnavailable",
    ] as const)(
      "keeps the device after %s, no fault of it",
      async (failure) => {
        expect(await failing(async () => err(failure))).toBe(device("kept"));
      },
    );
  });

  it("keeps the device a sync signed in with when it fails as siteChanged after", async () => {
    const { sync, deps } = setup(ok([]));
    await deps.devices.remember(owner, "earlier", device("none"));
    signingIn(deps, async () => err("siteChanged"));
    await sync();
    expect(await deps.devices.recall(owner)).toBe(device("after none"));
  });

  it("keeps it under the ID of the run that signed in, whose lease the store checks", async () => {
    const { sync, deps } = setup(ok([]));
    const runs: string[] = [];
    const devices = deps.devices;
    deps.devices = Object.assign(Object.create(devices), {
      remember: async (o: typeof owner, runId: string, d: RememberedDevice) => {
        runs.push(runId);
        await devices.remember(o, runId, d);
      },
    });
    signingIn(deps, async () => ok([account([])]));
    await sync();
    expect(runs).toEqual(["run-0"]);
  });
});
