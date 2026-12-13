import {
  type AccountId,
  type CalendarDate,
  type ChallengeId,
  type ConnectionId,
  type Credentials,
  err,
  failSync,
  newConnection,
  ok,
  type TransactionId,
  type UserId,
  type Yen,
} from "@moneybackward/domain";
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
} from "@moneybackward/usecase/memory";
import {
  DEMO_ONE_TIME_PASSWORD,
  DemoScraper,
} from "@moneybackward/infrastructure";
import type { Scraper } from "@moneybackward/usecase";
import { describe, expect, it } from "vitest";
import { handleSync } from "./sync";

const userId = "11111111-2222-3333-4444-555555555555" as UserId;
const connectionId = "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB" as ConnectionId;

function setup() {
  const connections = new MemoryConnections();
  connections.saved.set(`${userId}/${connectionId}`, {
    connection: newConnection(connectionId, userId, "demo", "デモ銀行"),
    credentials: {
      ciphertext: new Uint8Array(),
      iv: new Uint8Array(),
      tag: new Uint8Array(),
      encryptedDataKey: new Uint8Array(),
    },
  });
  const credentials = new MemoryCredentialsOpener();
  credentials.stored.set(
    `${userId}/${connectionId}`,
    {} as unknown as Credentials,
  );
  let next = 0;
  let now = new Date("2026-03-31T00:00:00.000Z");
  const deps = {
    connections,
    credentials,
    devices: new MemoryRememberedDevices(),
    scraperFor: (): Scraper => ({
      scrape: async () =>
        ok([
          {
            key: "1",
            kind: "bank" as const,
            name: "普通預金",
            balance: 1000 as Yen,
            period: {
              from: "2026-03-01" as CalendarDate,
              to: "2026-03-31" as CalendarDate,
            },
            lines: [],
          },
        ]),
    }),
    ...memoryRecords(),
    keyMacs: memoryKeyMacs,
    balances: new MemoryBalances(),
    newAccountId: () => "a1" as AccountId,
    newTransactionId: () => `t${next++}` as TransactionId,
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    changes: new MemoryConnectionChanges(),
    newChallengeId: () => "ch1" as ChallengeId,
    now: () => now,
    /** Passes the time; replaced to act as the User would while the sync waits. */
    pause: async (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    notifier: new MemoryNotifier(),
    notifiers: [] as MemoryNotifier[],
  };
  deps.notifiers.push(deps.notifier);
  return deps;
}

/** The parts of a Lambda context the handler reads, with all 15 minutes left. */
const context = (awsRequestId = "req-1") => ({
  awsRequestId,
  getRemainingTimeInMillis: () => 15 * 60 * 1000,
});

describe("the sync Lambda", () => {
  it("syncs the Connection an asynchronous invoke names", async () => {
    const deps = setup();
    // As LambdaSyncStarter sends it.
    const event = JSON.parse(
      JSON.stringify({ userId, connectionId, trigger: "manual" }),
    );
    expect(await handleSync(event, context(), deps)).toEqual({
      kind: "healthy",
    });
    expect(
      deps.connections.saved.get(`${userId}/${connectionId}`)?.connection
        .lastSucceededAt,
    ).toEqual(new Date("2026-03-31T00:00:00.000Z"));
    expect([...deps.balances.recorded.values()]).toHaveLength(1);
  });

  it("tells the User when a scheduled sync pauses the Connection", async () => {
    const deps = setup();
    deps.scraperFor = () => ({ scrape: async () => err("consentRequired") });
    // As the Connection's schedule sends it (SchedulerSyncSchedules).
    const event = JSON.parse(
      JSON.stringify({ userId, connectionId, trigger: "scheduled" }),
    );
    expect(await handleSync(event, context(), deps)).toEqual({
      kind: "paused",
      reason: "consentRequired",
    });
    expect(deps.notifier.sent).toEqual([
      {
        connection: {
          id: connectionId,
          userId,
          name: "デモ銀行",
          institution: "demo",
        },
        about: { kind: "syncFailed", reason: "consentRequired" },
      },
    ]);
  });

  describe("when the Institution asks for a one-time password", () => {
    const asking = (deps: ReturnType<typeof setup>) => {
      const scraperFor = deps.scraperFor;
      deps.scraperFor = () => ({
        async scrape(credentials, answer, device, readFrom) {
          const code = await answer({
            kind: "oneTimePassword",
            hint: "SMS",
          });
          if (code !== "123456") return err("challengeUnanswered");
          return scraperFor().scrape(credentials, answer, device, readFrom);
        },
      });
    };
    const event = { userId, connectionId, trigger: "manual" };
    const owner = { userId, connectionId } as const;

    it("waits a full answer window, then goes on with the User's answer", async () => {
      const deps = setup();
      asking(deps);
      const pause = deps.pause;
      deps.pause = async (ms) => {
        await pause(ms);
        const connection = await deps.connections.find(userId, connectionId);
        if (connection?.status.kind === "awaitingChallenge") {
          await deps.answers.give(owner, connection.status.challenge, {
            kind: "answered",
            text: "123456",
          });
        }
      };
      expect(await handleSync(event, context(), deps)).toEqual({
        kind: "healthy",
      });
      expect(deps.changes.published[1]?.status).toMatchObject({
        kind: "awaitingChallenge",
        challenge: { expiresAt: new Date("2026-03-31T00:10:00.000Z") },
      });
      expect(deps.balances.recorded.size).toBe(1);
    });

    it("ends as challengeUnanswered when no answer comes", async () => {
      const deps = setup();
      asking(deps);
      expect(await handleSync(event, context(), deps)).toEqual({
        kind: "failing",
        reason: "challengeUnanswered",
      });
    });
  });

  it("ends quietly while another run syncs the Connection", async () => {
    const deps = setup();
    deps.connections.leases.set(`${userId}/${connectionId}`, {
      token: "req-0",
      expiresAt: new Date("2026-03-31T00:17:00.000Z"),
    });
    expect(
      await handleSync(
        { userId, connectionId, trigger: "manual" },
        context("req-1"),
        deps,
      ),
    ).toBe("busy");
    expect(deps.balances.recorded.size).toBe(0);
  });

  it("ends quietly for a Connection that no longer exists", async () => {
    const event = {
      userId,
      connectionId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1AC",
      trigger: "manual",
    };
    expect(await handleSync(event, context(), setup())).toBeNull();
  });

  describe("started by the Connection's schedule", () => {
    // The Input SchedulerSyncSchedules gives the schedule, which Scheduler passes as the event.
    const scheduled = () =>
      JSON.parse(
        JSON.stringify({ userId, connectionId, trigger: "scheduled" }),
      );

    it("syncs a Connection that is not paused, telling open screens when it starts and ends", async () => {
      const deps = setup();
      const syncingWhenTold: boolean[] = [];
      const publish = deps.changes.publish.bind(deps.changes);
      deps.changes.publish = async (connection) => {
        const found = await deps.connections.findWithLease(
          userId,
          connectionId,
        );
        syncingWhenTold.push(found?.lease !== undefined);
        await publish(connection);
      };
      expect(await handleSync(scheduled(), context(), deps)).toEqual({
        kind: "healthy",
      });
      expect(syncingWhenTold).toEqual([true, false]);
    });

    it("signs in nowhere for a paused Connection", async () => {
      const deps = setup();
      const key = `${userId}/${connectionId}`;
      const saved = deps.connections.saved.get(key);
      if (!saved) throw new Error("no Connection");
      const paused = failSync(saved.connection, "consentRequired");
      deps.connections.saved.set(key, { ...saved, connection: paused });
      let signedIn = false;
      const scraperFor = deps.scraperFor;
      deps.scraperFor = () => {
        signedIn = true;
        return scraperFor();
      };
      expect(await handleSync(scheduled(), context(), deps)).toEqual(
        paused.status,
      );
      expect(signedIn).toBe(false);
      expect(deps.balances.recorded.size).toBe(0);
      expect(deps.changes.published).toEqual([]);
    });
  });

  it("skips the demo's Challenge once the demo remembers the device it signed in from", async () => {
    const deps = setup();
    deps.credentials.stored.set(`${userId}/${connectionId}`, {
      signInMethod: "loginId",
      values: { loginId: "otp-taro", password: "pw" },
    } as unknown as Credentials);
    deps.scraperFor = () => new DemoScraper(deps.now);
    const pause = deps.pause;
    deps.pause = async (ms) => {
      await pause(ms);
      const connection = await deps.connections.find(userId, connectionId);
      if (connection?.status.kind === "awaitingChallenge") {
        await deps.answers.give(
          { userId, connectionId },
          connection.status.challenge,
          { kind: "answered", text: DEMO_ONE_TIME_PASSWORD },
        );
      }
    };
    const challenged = () =>
      deps.changes.published.filter(
        (c) => c.status.kind === "awaitingChallenge",
      ).length;
    const event = { userId, connectionId, trigger: "manual" };

    expect(await handleSync(event, context("req-1"), deps)).toEqual({
      kind: "healthy",
    });
    expect(challenged()).toBe(1);
    expect(await handleSync(event, context("req-2"), deps)).toEqual({
      kind: "healthy",
    });
    expect(challenged()).toBe(1);
  });

  it.each([
    ["no event", undefined],
    ["a missing ID", { userId, trigger: "manual" }],
    [
      "an ID that would split a key",
      { userId: "u#1", connectionId, trigger: "manual" },
    ],
    [
      "a Connection ID the server never mints",
      {
        userId,
        connectionId: "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e7f",
        trigger: "manual",
      },
    ],
    ["no trigger", { userId, connectionId }],
    ["an unknown trigger", { userId, connectionId, trigger: "hourly" }],
  ])("refuses %s", async (_, event) => {
    await expect(handleSync(event, context(), setup())).rejects.toThrow();
  });
});
