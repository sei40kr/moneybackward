import {
  type AccountId,
  type BillingMonth,
  type CalendarDate,
  type ChallengeId,
  type ChallengeKind,
  type ConnectionId,
  type Credentials,
  DELETION_STALLS_AFTER_MS,
  failSync,
  type Institution,
  newChallenge,
  raiseChallenge,
  type TransactionId,
  type Session as DomainSession,
  type SessionId,
  type UserId,
  type Yen,
} from "@moneybackward/domain";
import {
  MemoryAccounts,
  MemoryChallengeAnswers,
  MemoryChallengeImages,
  MemoryConnections,
  MemoryPasswordChanges,
  MemoryDeletionStarter,
  MemoryNotificationSettings,
  MemoryPushSubscriptions,
  MemorySyncSchedules,
  MemorySyncStarter,
  MemoryTransactions,
  MemoryUserSessions,
  memorySealer,
} from "@moneybackward/usecase/memory";
import type { AppSyncResolverEvent } from "aws-lambda";
import { describe, expect, it, vi } from "vitest";
import type {
  AddConnectionInput,
  Connection,
  Session,
} from "./generated/graphql";
import { resolveScreenApi } from "./screen-api";

const sub = "11111111-2222-3333-4444-555555555555";
const requestId = "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e7f";
/** What the server mints for the first Connection added; the next ones end in B, C, ... */
const addedId = "01KC4ZQ6R8S0V7T3W9X2Y5Z1AA";
const password = "s3cret-password";
// 05:00 on Japan time.
const now = new Date("2026-12-10T20:00:00Z");

/** An AppSync direct Lambda resolver event for a caller signed in with the user pool. */
const event = (
  parentTypeName: string,
  fieldName: string,
  args: Record<string, unknown> = {},
  sid: string | undefined = "tkn-here",
): AppSyncResolverEvent<Record<string, unknown>> => ({
  arguments: args,
  identity: {
    sub,
    username: sub,
    issuer: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_abc",
    defaultAuthStrategy: "ALLOW",
    sourceIp: ["203.0.113.1"],
    groups: null,
    claims: { sub, ...(sid && { sid }) },
  },
  source: null,
  request: { headers: {}, domainName: null },
  info: {
    selectionSetList: ["id"],
    selectionSetGraphQL: "{ id }",
    parentTypeName,
    fieldName,
    variables: {},
  },
  prev: null,
  stash: {},
});

const setup = (offered: Institution[] = ["demo"]) => {
  let minted = 0;
  const deps = {
    connections: new MemoryConnections(),
    sealer: memorySealer,
    syncs: new MemorySyncStarter(),
    deletions: new MemoryDeletionStarter(),
    schedules: new MemorySyncSchedules(),
    offered: new Set(offered),
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    newConnectionId: () =>
      `${addedId.slice(0, -1)}${"ABCDEFGH"[minted++]}` as ConnectionId,
    accounts: new MemoryAccounts(),
    transactions: new MemoryTransactions(),
    sessions: new MemoryUserSessions(),
    passwords: new MemoryPasswordChanges(),
    now: () => now,
    pushSubscriptions: new MemoryPushSubscriptions(),
    notificationSettings: new MemoryNotificationSettings(),
    pushPublicKey: "BPublicKey",
  };
  const add = (input: Partial<AddConnectionInput> = {}) =>
    resolveScreenApi(
      event("Mutation", "addConnection", {
        input: {
          requestId,
          institution: "demo",
          name: "",
          signInMethod: "loginId",
          credentials: [
            { name: "loginId", value: "taro" },
            { name: "password", value: password },
          ],
          ...input,
        },
      }),
      deps,
    );
  const syncNow = (connectionId = addedId) =>
    resolveScreenApi(event("Mutation", "syncNow", { connectionId }), deps);
  /** Leaves the added Connection as a sync does when the Institution asks a Challenge. */
  const raise = (
    kind: Exclude<ChallengeKind, "question">,
    hint?: string,
    qrCode = true,
  ) => {
    const [saved] = deps.connections.saved.values();
    if (!saved) throw new Error("not added");
    saved.connection = raiseChallenge(
      saved.connection,
      newChallenge(
        "ch1" as ChallengeId,
        kind === "approval" ? { kind, hint, qrCode } : { kind, hint },
        now,
        new Date(now.getTime() + 60 * 60_000),
      ),
    );
  };
  return { deps, add, syncNow, raise };
};

/** Today at the minute past 06:00 on Japan time that the Connection was scheduled for. */
const scheduledToday = (deps: ReturnType<typeof setup>["deps"]) => {
  const at = deps.schedules.scheduled.get(`${sub}/${addedId}`);
  if (at?.hour !== 6) throw new Error("not scheduled from 06:00 to 06:59");
  return `2026-12-10T21:${String(at.minute).padStart(2, "0")}:00.000Z`;
};

describe("Query.institutions", () => {
  it("lists the offered Institutions with their Sign-in Methods", async () => {
    const { deps } = setup();
    expect(
      await resolveScreenApi(event("Query", "institutions"), deps),
    ).toEqual([
      {
        id: "demo",
        name: "デモ銀行",
        brandColor: "#0F766E",
        signInMethods: [
          {
            id: "loginId",
            label: "ログインID",
            credentialFields: [
              { name: "loginId", label: "ログインID", secret: false },
              { name: "password", label: "ログインパスワード", secret: true },
            ],
          },
        ],
      },
    ]);
  });

  it("lists nothing the deploy does not offer", async () => {
    const { deps } = setup([]);
    expect(
      await resolveScreenApi(event("Query", "institutions"), deps),
    ).toEqual([]);
  });
});

describe("Mutation.addConnection", () => {
  it("adds a Connection for the caller, named after its Institution", async () => {
    const { deps, add } = setup();
    expect(await add()).toEqual({
      id: addedId,
      institution: "demo",
      name: "デモ銀行",
      status: { kind: "healthy", reason: null },
      lastSucceededAt: null,
      nextSyncAt: scheduledToday(deps),
      syncing: false,
      challenge: null,
      syncTime: null,
    });
    const [saved] = deps.connections.saved.values();
    expect(saved?.connection.userId).toBe(sub);
  });

  it("starts the first sync of the Connection it added", async () => {
    const { deps, add } = setup();
    await add();
    expect(deps.syncs.started).toEqual([
      { userId: sub, connectionId: addedId },
    ]);
  });

  it("adds nothing more when the request is sent again", async () => {
    const { deps, add } = setup();
    await add();
    expect(await add({ name: "別の名前" })).toMatchObject({ id: addedId });
    expect(deps.connections.saved.size).toBe(1);
  });

  it("adds another Connection, under an ID of its own, for another request", async () => {
    const { add } = setup();
    await add();
    expect(
      await add({ requestId: "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e80" }),
    ).toMatchObject({ id: "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB" });
  });

  it("treats a request ID in capitals as the same request", async () => {
    const { deps, add } = setup();
    await add();
    expect(await add({ requestId: requestId.toUpperCase() })).toMatchObject({
      id: addedId,
    });
    expect(deps.connections.saved.size).toBe(1);
  });

  it.each<[string, Partial<AddConnectionInput>, string]>([
    [
      "an Institution not offered",
      { institution: "bank" },
      "institutionNotOffered",
    ],
    [
      "a missing Credential Field",
      { credentials: [{ name: "loginId", value: "taro" }] },
      "missingCredential",
    ],
    [
      "a Sign-in Method the Institution does not offer",
      { signInMethod: "contract" },
      "unknownSignInMethod",
    ],
    [
      "a request ID that is not a UUID",
      { requestId: "c#1" },
      "invalidRequestId",
    ],
    ["a name over the limit", { name: "あ".repeat(51) }, "nameTooLong"],
  ])("refuses %s with its code alone", async (_, input, code) => {
    const { deps, add } = setup();
    await expect(add(input)).rejects.toThrow(new Error(code));
    expect(deps.connections.saved.size).toBe(0);
  });

  it("hides any other failure behind internalError", async () => {
    const { deps, add } = setup();
    const arn =
      "arn:aws:dynamodb:us-east-1:123456789012:table/MoneyBackward-dev-Table";
    deps.connections.add = async () => {
      throw new Error(`User is not authorized to access ${arn}`);
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(add()).rejects.toThrow(new Error("internalError"));
  });

  it("is refused to a caller without a user pool identity", async () => {
    const { deps } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      resolveScreenApi(
        { ...event("Mutation", "addConnection"), identity: null },
        deps,
      ),
    ).rejects.toThrow(new Error("internalError"));
  });
});

describe("Query.connections", () => {
  it("lists the caller's Connections with their next sync", async () => {
    const { deps, add } = setup();
    await add();
    expect(await resolveScreenApi(event("Query", "connections"), deps)).toEqual(
      [
        expect.objectContaining({
          id: addedId,
          nextSyncAt: scheduledToday(deps),
        }),
      ],
    );
  });

  it("shows no next sync for a paused Connection", async () => {
    const { deps, add } = setup();
    await add();
    const [saved] = deps.connections.saved.values();
    if (!saved) throw new Error("not added");
    saved.connection = failSync(saved.connection, "consentRequired");
    const [listed] = (await resolveScreenApi(
      event("Query", "connections"),
      deps,
    )) as Connection[];
    expect(listed).toMatchObject({
      status: { kind: "paused", reason: "consentRequired" },
      nextSyncAt: null,
    });
  });

  it("says a Connection is syncing while a sync's lease on it has not expired", async () => {
    const { deps, add } = setup();
    await add();
    const syncing = async () =>
      (
        (await resolveScreenApi(
          event("Query", "connections"),
          deps,
        )) as Connection[]
      )[0]?.syncing;
    expect(await syncing()).toBe(false);
    const lease = { token: "run", expiresAt: new Date(now.getTime() + 1) };
    deps.connections.leases.set(`${sub}/${addedId}`, lease);
    expect(await syncing()).toBe(true);
    lease.expiresAt = now;
    expect(await syncing()).toBe(false);
  });

  it("lists none of another User's Connections", async () => {
    const { deps, add } = setup();
    await add();
    const other = event("Query", "connections");
    other.identity = {
      ...other.identity,
      sub: "another",
    } as typeof other.identity;
    expect(await resolveScreenApi(other, deps)).toEqual([]);
  });
});

describe("Query.transaction", () => {
  const accountId = "01KC4ZQ6R8S0V7T3W9X2Y5Z1B0";
  const transactionId = "01KC4ZQ6R8S0V7T3W9X2Y5Z1C0";
  const setupHeld = async () => {
    const { deps, add } = setup();
    await add();
    await deps.accounts.save(sub as UserId, {
      id: accountId as AccountId,
      connectionId: addedId as ConnectionId,
      institutionKeyMac: "h",
      kind: "card",
      name: "カード",
    });
    await deps.transactions.save(sub as UserId, [
      {
        id: transactionId as TransactionId,
        accountId: accountId as AccountId,
        status: { kind: "posted", postedOn: "2026-12-08" as CalendarDate },
        revisions: [
          {
            amount: -3480 as Yen,
            usedOn: "2026-12-06" as CalendarDate,
            description: "AMAZON.CO.JP",
            recordedAt: new Date("2026-12-07T21:05:00.000Z"),
          },
          {
            amount: -3480 as Yen,
            usedOn: "2026-12-06" as CalendarDate,
            description: "ｱﾏｿﾞﾝ",
            recordedAt: new Date("2026-12-06T21:04:00.000Z"),
          },
        ],
        offset: {
          cardAccountId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1B1" as AccountId,
          month: "2026-11" as BillingMonth,
        },
      },
    ]);
    return deps;
  };
  const find = (args: Record<string, string>) => ({
    connectionId: addedId,
    accountId,
    id: transactionId,
    ...args,
  });

  it("reads one Transaction of the caller's by its Connection, Account and ID", async () => {
    const deps = await setupHeld();
    expect(
      await resolveScreenApi(event("Query", "transaction", find({})), deps),
    ).toEqual({
      id: transactionId,
      status: { kind: "posted", postedOn: "2026-12-08" },
      amount: -3480,
      usedOn: "2026-12-06",
      description: "AMAZON.CO.JP",
      revisions: [
        {
          amount: -3480,
          usedOn: "2026-12-06",
          description: "AMAZON.CO.JP",
          recordedAt: "2026-12-07T21:05:00.000Z",
        },
        {
          amount: -3480,
          usedOn: "2026-12-06",
          description: "ｱﾏｿﾞﾝ",
          recordedAt: "2026-12-06T21:04:00.000Z",
        },
      ],
      offset: { cardAccountId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1B1", month: "2026-11" },
    });
  });

  it.each([
    ["another Connection", { connectionId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB" }],
    ["another Account", { accountId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1B1" }],
    ["another ID", { id: "01KC4ZQ6R8S0V7T3W9X2Y5Z1C1" }],
    ["an ID the server never mints", { id: "c#1" }],
  ])("is null under %s", async (_, args) => {
    const deps = await setupHeld();
    expect(
      await resolveScreenApi(event("Query", "transaction", find(args)), deps),
    ).toBeNull();
  });

  it("is null for another User, under the same IDs", async () => {
    const deps = await setupHeld();
    const other = event("Query", "transaction", find({}));
    other.identity = {
      ...other.identity,
      sub: "another",
    } as typeof other.identity;
    expect(await resolveScreenApi(other, deps)).toBeNull();
  });
});

describe("Mutation.syncNow", () => {
  it("starts a sync of the caller's Connection and returns it", async () => {
    const { deps, add, syncNow } = setup();
    await add();
    expect(await syncNow()).toMatchObject({ id: addedId });
    // The first sync, then this one.
    expect(deps.syncs.started).toEqual([
      { userId: sub, connectionId: addedId },
      { userId: sub, connectionId: addedId },
    ]);
  });

  it.each([
    ["a Connection the caller does not have", "connectionNotFound", addedId],
    ["an ID that is no Connection's", "connectionNotFound", "c#1"],
    [
      "the ID in other letter case",
      "connectionNotFound",
      addedId.toLowerCase(),
    ],
  ])("refuses %s with its code alone", async (_, code, connectionId) => {
    const { deps, syncNow } = setup();
    await expect(syncNow(connectionId)).rejects.toThrow(new Error(code));
    expect(deps.syncs.started).toEqual([]);
  });

  it("refuses a Connection a sync holds", async () => {
    const { deps, add, syncNow } = setup();
    await add();
    deps.connections.leases.set(`${sub}/${addedId}`, {
      token: "run",
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await expect(syncNow()).rejects.toThrow(new Error("syncing"));
  });

  it("refuses a Connection whose Credentials were rejected", async () => {
    const { deps, add, syncNow } = setup();
    await add();
    const [saved] = deps.connections.saved.values();
    if (!saved) throw new Error("not added");
    saved.connection = failSync(saved.connection, "credentialsRejected");
    await expect(syncNow()).rejects.toThrow(new Error("credentialsRejected"));
  });

  it("hides a sync that fails to start behind internalError", async () => {
    const { deps, add, syncNow } = setup();
    await add();
    deps.syncs.start = async () => {
      throw new Error("Lambda is unavailable");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(syncNow()).rejects.toThrow(new Error("internalError"));
  });
});

describe("Mutation.updateCredentials", () => {
  const newPassword = "n3w-secret-password";
  const update = (
    deps: ReturnType<typeof setup>["deps"],
    input: Record<string, unknown> = {},
  ) =>
    resolveScreenApi(
      event("Mutation", "updateCredentials", {
        input: {
          requestId: "5d0c8a4e-1f2b-4c3d-9e8f-7a6b5c4d3e2f",
          connectionId: addedId,
          signInMethod: "loginId",
          credentials: [
            { name: "loginId", value: "taro" },
            { name: "password", value: newPassword },
          ],
          ...input,
        },
      }),
      deps,
    );

  it("resumes a Connection whose Credentials were rejected, and starts a sync", async () => {
    const { deps, add } = setup();
    await add();
    const [saved] = deps.connections.saved.values();
    if (!saved) throw new Error("not added");
    saved.connection = failSync(saved.connection, "credentialsRejected");
    expect(await update(deps)).toMatchObject({
      id: addedId,
      status: { kind: "healthy", reason: null },
      nextSyncAt: scheduledToday(deps),
      syncing: false,
    });
    expect(deps.syncs.started).toHaveLength(2);
    const [after] = deps.connections.saved.values();
    expect(after?.credentials).toEqual(
      await memorySealer.seal(
        {
          signInMethod: "loginId",
          values: { loginId: "taro", password: newPassword },
        } as unknown as Credentials,
        { userId: sub as UserId, connectionId: addedId as ConnectionId },
      ),
    );
  });

  it.each([
    [
      "a Connection the caller does not have",
      { connectionId: "01KC4ZQ6R8S0V7T3W9X2Y5Z1ZZ" },
      "connectionNotFound",
    ],
    [
      "an ID that is no Connection's",
      { connectionId: "c#1" },
      "connectionNotFound",
    ],
    ["a request ID that is no UUID", { requestId: "r1" }, "invalidRequestId"],
    [
      "Credentials missing a field",
      { credentials: [{ name: "loginId", value: "taro" }] },
      "missingCredential",
    ],
  ])("refuses %s with its code alone", async (_, input, code) => {
    const { deps, add } = setup();
    await add();
    await expect(update(deps, input)).rejects.toThrow(new Error(code));
    expect(deps.syncs.started).toHaveLength(1);
  });

  it("refuses a Connection a sync holds", async () => {
    const { deps, add } = setup();
    await add();
    deps.connections.leases.set(`${sub}/${addedId}`, {
      token: "run",
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await expect(update(deps)).rejects.toThrow(new Error("syncing"));
  });
});

describe("Mutation.changeConnectionSettings", () => {
  const change = (
    deps: ReturnType<typeof setup>["deps"],
    input: Record<string, unknown> = {},
  ) =>
    resolveScreenApi(
      event("Mutation", "changeConnectionSettings", {
        input: {
          connectionId: addedId,
          name: "生活費用",
          syncTime: { hour: 21, minute: 30 },
          ...input,
        },
      }),
      deps,
    );

  it("renames the Connection and moves its schedule to the time chosen", async () => {
    const { deps, add } = setup();
    await add();
    expect(await change(deps)).toMatchObject({
      id: addedId,
      name: "生活費用",
      syncTime: { hour: 21, minute: 30 },
      // 21:30 on Japan time, later today there.
      nextSyncAt: "2026-12-11T12:30:00.000Z",
    });
    expect(deps.schedules.scheduled.get(`${sub}/${addedId}`)).toEqual({
      hour: 21,
      minute: 30,
    });
  });

  it("makes the sync time automatic again with none", async () => {
    const { deps, add } = setup();
    await add();
    await change(deps);
    expect(await change(deps, { syncTime: null })).toMatchObject({
      syncTime: null,
    });
    expect(deps.schedules.scheduled.get(`${sub}/${addedId}`)?.hour).toBe(6);
  });

  it.each([
    ["a name over the limit", { name: "あ".repeat(51) }, "nameTooLong"],
    [
      "a time no day has",
      { syncTime: { hour: 24, minute: 0 } },
      "invalidSyncTime",
    ],
    [
      "an ID that is no Connection's",
      { connectionId: "c#1" },
      "connectionNotFound",
    ],
  ])("refuses %s with its code alone", async (_, input, code) => {
    const { deps, add } = setup();
    await add();
    await expect(change(deps, input)).rejects.toThrow(new Error(code));
  });
});

describe("Mutation.deleteConnection", () => {
  const remove = (
    deps: ReturnType<typeof setup>["deps"],
    connectionId = addedId,
  ) =>
    resolveScreenApi(
      event("Mutation", "deleteConnection", { connectionId }),
      deps,
    );

  it("marks the caller's Connection deleting, deletes its schedule, starts the run, and returns its ID", async () => {
    const { deps, add } = setup();
    await add();
    expect(await remove(deps)).toBe(addedId);
    expect(deps.schedules.scheduled.size).toBe(0);
    expect(deps.deletions.started).toEqual([
      { userId: sub, connectionId: addedId },
    ]);
    // Listed until the run deletes it, with no next sync.
    expect(
      await resolveScreenApi(event("Query", "connections"), deps),
    ).toMatchObject([
      {
        id: addedId,
        status: { kind: "deleting", reason: null },
        nextSyncAt: null,
        syncing: false,
      },
    ]);
  });

  it("lists a deletion that stalled as failed, and starts it again when sent again", async () => {
    const { deps, add } = setup();
    await add();
    await remove(deps);
    const later = {
      ...deps,
      now: () => new Date(now.getTime() + DELETION_STALLS_AFTER_MS + 1),
    };
    const listed = () => resolveScreenApi(event("Query", "connections"), later);
    expect(await listed()).toMatchObject([
      { status: { kind: "deletionFailed" } },
    ]);
    expect(await remove(later)).toBe(addedId);
    expect(await listed()).toMatchObject([{ status: { kind: "deleting" } }]);
    expect(deps.deletions.started).toHaveLength(2);
  });

  it("refuses any change to a Connection being deleted, and schedules nothing", async () => {
    const { deps, add } = setup();
    await add();
    await remove(deps);
    const call = (fieldName: string, args: Record<string, unknown>) =>
      resolveScreenApi(event("Mutation", fieldName, args), deps);
    await expect(call("syncNow", { connectionId: addedId })).rejects.toThrow(
      new Error("deleting"),
    );
    await expect(
      call("changeConnectionSettings", {
        input: { connectionId: addedId, name: "x", syncTime: null },
      }),
    ).rejects.toThrow(new Error("deleting"));
    await expect(
      call("updateCredentials", {
        input: {
          requestId: "5d0c8a4e-1f2b-4c3d-9e8f-7a6b5c4d3e2f",
          connectionId: addedId,
          signInMethod: "loginId",
          credentials: [
            { name: "loginId", value: "taro" },
            { name: "password", value: "p" },
          ],
        },
      }),
    ).rejects.toThrow(new Error("deleting"));
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("succeeds for a Connection that is gone, or never was", async () => {
    const { deps } = setup();
    expect(await remove(deps)).toBe(addedId);
    expect(await remove(deps, "c#1")).toBe("c#1");
  });

  it("refuses while a sync holds the Connection", async () => {
    const { deps, add } = setup();
    await add();
    deps.connections.leases.set(`${sub}/${addedId}`, {
      token: "run",
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await expect(remove(deps)).rejects.toThrow(new Error("syncing"));
    expect(deps.connections.saved.size).toBe(1);
  });
});

describe("a Challenge", () => {
  /** The answer the sync would take, which leaves none behind. */
  const taken = (deps: ReturnType<typeof setup>["deps"]) =>
    deps.answers.take(
      { userId: sub as UserId, connectionId: addedId as ConnectionId },
      "ch1" as ChallengeId,
    );

  const answer = (connectionId = addedId, text = "123456") =>
    event("Mutation", "answerChallenge", { connectionId, answer: text });
  const skip = (connectionId = addedId) =>
    event("Mutation", "skipChallenge", { connectionId });

  it("shows on the Connection with what the screens need", async () => {
    const { deps, add, raise } = setup();
    await add();
    raise("oneTimePassword", "末尾 •••• 21 の携帯電話番号に送信されています。");
    const [listed] = (await resolveScreenApi(
      event("Query", "connections"),
      deps,
    )) as Connection[];
    expect(listed).toMatchObject({
      status: { kind: "awaitingChallenge", reason: null },
      challenge: {
        id: "ch1",
        kind: "oneTimePassword",
        hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
        expiresAt: "2026-12-10T20:10:00.000Z",
        imageUrl: null,
      },
    });
  });

  it("shows a CAPTCHA with a URL of its image, for the caller's own Connection", async () => {
    const { deps, add, raise } = setup();
    await add();
    raise("captcha");
    const [listed] = (await resolveScreenApi(
      event("Query", "connections"),
      deps,
    )) as Connection[];
    expect(listed?.challenge).toMatchObject({
      hint: null,
      imageUrl: `https://images.example/${sub}/${addedId}/ch1/0`,
    });
  });

  it.each([
    [true, `https://images.example/${sub}/${addedId}/ch1/0`],
    [false, null],
  ])(
    "shows an approval, by QR code %s, with its code's URL",
    async (qrCode, imageUrl) => {
      const { deps, add, raise } = setup();
      await add();
      raise("approval", undefined, qrCode);
      const [listed] = (await resolveScreenApi(
        event("Query", "connections"),
        deps,
      )) as Connection[];
      expect(listed?.challenge).toMatchObject({ kind: "approval", imageUrl });
    },
  );

  it("is null on a Connection no sync waits on", async () => {
    const { deps, add } = setup();
    await add();
    expect(
      await resolveScreenApi(event("Query", "connections"), deps),
    ).toMatchObject([{ challenge: null }]);
  });

  describe("Mutation.answerChallenge", () => {
    it("hands the answer to the waiting sync and returns the Connection", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("oneTimePassword");
      // A sync waits on an open Challenge, so it holds the Connection.
      expect(await resolveScreenApi(answer(), deps)).toMatchObject({
        id: addedId,
        status: { kind: "awaitingChallenge" },
        syncing: true,
      });
      expect(await taken(deps)).toEqual({
        kind: "answered",
        text: "123456",
      });
    });

    it("refuses a second answer", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("oneTimePassword");
      await resolveScreenApi(answer(), deps);
      await expect(
        resolveScreenApi(answer(addedId, "654321"), deps),
      ).rejects.toThrow(new Error("challengeAnswered"));
    });

    it.each([
      ["no sync waiting", "noChallenge", addedId, "123456", false],
      ["a blank answer", "answerMissing", addedId, " ", true],
      ["an ID that is no Connection's", "connectionNotFound", "c#1", "1", true],
    ])(
      "refuses %s with its code alone",
      async (_, code, connectionId, text, waiting) => {
        const { deps, add, raise } = setup();
        await add();
        if (waiting) raise("oneTimePassword");
        await expect(
          resolveScreenApi(answer(connectionId, text), deps),
        ).rejects.toThrow(new Error(code));
        expect(await taken(deps)).toBeUndefined();
      },
    );

    it("refuses another User's Connection", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("oneTimePassword");
      const other = answer();
      other.identity = {
        ...other.identity,
        sub: "another",
      } as typeof other.identity;
      await expect(resolveScreenApi(other, deps)).rejects.toThrow(
        new Error("connectionNotFound"),
      );
      expect(await taken(deps)).toBeUndefined();
    });

    it("keeps the answer out of the error it hides behind internalError", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("oneTimePassword");
      deps.answers.give = async (_owner, _challenge, given) => {
        throw new Error(`ValidationException: ${JSON.stringify(given)}`);
      };
      vi.spyOn(console, "error").mockImplementation(() => {});
      const failed = await resolveScreenApi(answer(), deps).catch(
        (error: Error) => error,
      );
      expect(failed).toEqual(new Error("internalError"));
    });
  });

  describe("Mutation.approveChallenge", () => {
    const approve = (connectionId = addedId) =>
      event("Mutation", "approveChallenge", { connectionId });

    it("tells the waiting sync the User approved, and returns the Connection", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("approval");
      expect(await resolveScreenApi(approve(), deps)).toMatchObject({
        id: addedId,
        status: { kind: "awaitingChallenge" },
        syncing: true,
      });
      expect(await taken(deps)).toEqual({ kind: "approved" });
    });

    it("refuses a Challenge that takes text, and text for an approval", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("oneTimePassword");
      await expect(resolveScreenApi(approve(), deps)).rejects.toThrow(
        new Error("wrongKind"),
      );
      raise("approval");
      await expect(resolveScreenApi(answer(), deps)).rejects.toThrow(
        new Error("wrongKind"),
      );
      expect(await taken(deps)).toBeUndefined();
    });
  });

  describe("Mutation.skipChallenge", () => {
    it("tells the waiting sync to stop and returns the Connection", async () => {
      const { deps, add, raise } = setup();
      await add();
      raise("captcha");
      expect(await resolveScreenApi(skip(), deps)).toMatchObject({
        id: addedId,
      });
      expect(await taken(deps)).toEqual({
        kind: "skipped",
      });
    });

    it("refuses a Connection no sync waits on", async () => {
      const { deps, add } = setup();
      await add();
      await expect(resolveScreenApi(skip(), deps)).rejects.toThrow(
        new Error("noChallenge"),
      );
    });
  });
});

/** The same event as another User would send it. */
const asAnother = <T>(e: AppSyncResolverEvent<T>): AppSyncResolverEvent<T> => ({
  ...e,
  identity: { ...e.identity, sub: "another" } as typeof e.identity,
});

describe("Sessions", () => {
  const held = (id: string, lastUsedAt: string): DomainSession => ({
    id: id as SessionId,
    device: "Chrome, macOS",
    country: id === "tkn-here" ? "Japan" : undefined,
    lastUsedAt: new Date(lastUsedAt),
  });
  const withSessions = () => {
    const { deps } = setup();
    deps.sessions.held.set(sub as UserId, [
      held("tkn-there", "2026-12-09T00:00:00Z"),
      held("tkn-here", "2026-12-10T00:00:00Z"),
      held("tkn-elsewhere", "2026-12-08T00:00:00Z"),
    ]);
    return deps;
  };
  const call = (
    deps: ReturnType<typeof setup>["deps"],
    parent: string,
    field: string,
    args: Record<string, unknown> = {},
    sid?: string,
  ) => resolveScreenApi(event(parent, field, args, sid), deps);

  it("lists the User's Sessions, the one used last first, marking the caller's", async () => {
    const deps = withSessions();
    expect(await call(deps, "Query", "sessions")).toEqual([
      {
        id: "tkn-here",
        device: "Chrome, macOS",
        country: "Japan",
        lastUsedAt: "2026-12-10T00:00:00.000Z",
        current: true,
      },
      expect.objectContaining({
        id: "tkn-there",
        country: null,
        current: false,
      }),
      expect.objectContaining({ id: "tkn-elsewhere", current: false }),
    ]);
  });

  it("logs out one Session, or every other one, and lists what is left", async () => {
    const deps = withSessions();
    const left = (await call(deps, "Mutation", "logOutSession", {
      id: "tkn-there",
    })) as Session[];
    expect(left.map((s) => s.id)).toEqual(["tkn-here", "tkn-elsewhere"]);
    // Gone already, or never an ID at all: nothing left to do.
    for (const id of ["tkn-there", "not an ID"]) {
      expect(
        (
          (await call(deps, "Mutation", "logOutSession", { id })) as Session[]
        ).map((s) => s.id),
      ).toEqual(["tkn-here", "tkn-elsewhere"]);
    }
    const others = (await call(
      deps,
      "Mutation",
      "logOutOtherSessions",
    )) as Session[];
    expect(others.map((s) => s.id)).toEqual(["tkn-here"]);
  });

  it("marks none as the caller's, and logs out every one, for a sign-in without a Session", async () => {
    const deps = withSessions();
    const listed = (await call(deps, "Query", "sessions", {}, "")) as Session[];
    expect(listed.some((s) => s.current)).toBe(false);
    expect(await call(deps, "Mutation", "logOutOtherSessions", {}, "")).toEqual(
      [],
    );
  });

  it("refuses every change from a sign-in whose Session was logged out", async () => {
    const deps = withSessions();
    await deps.sessions.revoke(sub as UserId, "tkn-here" as SessionId);
    for (const [field, args] of [
      ["logOutSession", { id: "tkn-there" }],
      ["logOutOtherSessions", {}],
      ["passwordChanged", {}],
    ] as const) {
      await expect(call(deps, "Mutation", field, args)).rejects.toThrow(
        "sessionLoggedOut",
      );
    }
    expect(
      ((await call(deps, "Query", "sessions")) as Session[]).map((s) => s.id),
    ).toEqual(["tkn-there", "tkn-elsewhere"]);
    expect(await call(deps, "Query", "passwordChangedAt")).toBeNull();
  });

  it("records a password change", async () => {
    const deps = withSessions();
    expect(await call(deps, "Query", "passwordChangedAt")).toBeNull();
    expect(await call(deps, "Mutation", "passwordChanged")).toBe(
      now.toISOString(),
    );
    expect(await call(deps, "Query", "passwordChangedAt")).toBe(
      now.toISOString(),
    );
  });
});

describe("notifications", () => {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/device",
    p256dh: `B${"A".repeat(86)}`,
    auth: "A".repeat(22),
  };
  const settings = (deps: ReturnType<typeof setup>["deps"]) =>
    resolveScreenApi(event("Query", "notificationSettings", {}), deps);

  it("has email on and gives the key to subscribe with, until the User turns email off", async () => {
    const { deps } = setup();
    expect(await settings(deps)).toEqual({
      email: true,
      pushPublicKey: "BPublicKey",
    });
    expect(
      await resolveScreenApi(
        event("Mutation", "setEmailNotifications", { enabled: false }),
        deps,
      ),
    ).toEqual({ email: false, pushPublicKey: "BPublicKey" });
    expect(await settings(deps)).toMatchObject({ email: false });
    // Another User's stays on.
    expect(
      await resolveScreenApi(
        asAnother(event("Query", "notificationSettings", {})),
        deps,
      ),
    ).toMatchObject({ email: true });
  });

  it("subscribes the caller's device, and unsubscribes it by its endpoint", async () => {
    const { deps } = setup();
    const subscribe = event("Mutation", "subscribePush", {
      input: subscription,
    });
    expect(await resolveScreenApi(subscribe, deps)).toBe(true);
    expect(await resolveScreenApi(subscribe, deps)).toBe(true);
    expect(await deps.pushSubscriptions.ofUser(sub as UserId)).toEqual([
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
    ]);
    const unsubscribe = event("Mutation", "unsubscribePush", {
      endpoint: subscription.endpoint,
    });
    await resolveScreenApi(asAnother(unsubscribe), deps);
    expect(await deps.pushSubscriptions.ofUser(sub as UserId)).toHaveLength(1);
    expect(await resolveScreenApi(unsubscribe, deps)).toBe(true);
    expect(await resolveScreenApi(unsubscribe, deps)).toBe(true);
    expect(await deps.pushSubscriptions.ofUser(sub as UserId)).toEqual([]);
  });

  it("refuses an endpoint off the known push services", async () => {
    const { deps } = setup();
    await expect(
      resolveScreenApi(
        event("Mutation", "subscribePush", {
          input: { ...subscription, endpoint: "https://169.254.169.254/" },
        }),
        deps,
      ),
    ).rejects.toThrow("invalidSubscription");
    expect(await deps.pushSubscriptions.ofUser(sub as UserId)).toEqual([]);
  });
});
