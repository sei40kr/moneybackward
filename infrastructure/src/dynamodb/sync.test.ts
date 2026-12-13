import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import {
  type CalendarDate,
  type ChallengeId,
  type ConnectionId,
  type Credentials,
  newConnection,
  ok,
  type RequestId,
  type UserId,
  type Yen,
} from "@moneybackward/domain";
import {
  answerChallenge,
  type Scraper,
  syncConnection,
} from "@moneybackward/usecase";
import {
  MemoryChallengeImages,
  MemoryConnectionChanges,
  MemoryCredentialsOpener,
  MemoryRememberedDevices,
  memoryKeyMacs,
} from "@moneybackward/usecase/memory";
import { expect, it } from "vitest";
import { DynamoDbChallengeAnswers } from "./challenge-answers";
import { DynamoDbConnections } from "./connections";
import { newAccountId, transactionIdFactory } from "./ids";
import { localTable } from "./local";
import {
  DynamoDbAccounts,
  DynamoDbBalances,
  DynamoDbOffsets,
  DynamoDbStatements,
  DynamoDbTransactions,
} from "./records";

const table = localTable();
const userId = "u1" as UserId;
const connectionId = "c1" as ConnectionId;
const day = (text: string) => text as CalendarDate;

it("lets one of two concurrent syncs of a Connection write, and the other do nothing", async () => {
  const connections = new DynamoDbConnections(table.db, table.name);
  await connections.add(
    newConnection(connectionId, userId, "demo", "x"),
    {
      ciphertext: new Uint8Array(1),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new Uint8Array(1),
    },
    "r1" as RequestId,
  );
  const credentials = new MemoryCredentialsOpener();
  credentials.stored.set(`${userId}/${connectionId}`, {} as Credentials);
  let scrapes = 0;
  const scraper: Scraper = {
    async scrape() {
      scrapes++;
      // Long enough for the other sync to try the lease meanwhile.
      await new Promise((resolve) => setTimeout(resolve, 50));
      return ok([
        {
          key: "1",
          kind: "bank" as const,
          name: "普通預金",
          balance: 1000 as Yen,
          period: { from: day("2026-03-01"), to: day("2026-03-31") },
          lines: [
            {
              usedOn: day("2026-03-02"),
              amount: -500 as Yen,
              description: "x",
              status: { kind: "pending" as const },
            },
          ],
        },
      ]);
    },
  };
  const now = new Date("2026-03-31T00:00:00.000Z");
  const deps = {
    connections,
    credentials,
    devices: new MemoryRememberedDevices(),
    scraperFor: () => scraper,
    accounts: new DynamoDbAccounts(table.db, table.name),
    keyMacs: memoryKeyMacs,
    balances: new DynamoDbBalances(table.db, table.name),
    transactions: new DynamoDbTransactions(table.db, table.name),
    statements: new DynamoDbStatements(table.db, table.name),
    offsets: new DynamoDbOffsets(table.db, table.name),
    newAccountId,
    newTransactionId: transactionIdFactory(),
    answers: new DynamoDbChallengeAnswers(table.db, table.name),
    images: new MemoryChallengeImages(),
    changes: new MemoryConnectionChanges(),
    newChallengeId: () => "ch1" as ChallengeId,
    now: () => now,
    pause: async () => {},
    notifiers: [],
  };
  const run = (id: string) =>
    syncConnection(
      deps,
      { userId, connectionId },
      { id, deadline: new Date(now.getTime() + 60_000), trigger: "manual" },
    );

  const results = await Promise.all([run("a"), run("b")]);
  expect(results.filter((result) => result === "busy")).toHaveLength(1);
  expect(results.filter((result) => result !== "busy")).toMatchObject([
    { status: { kind: "healthy" }, lastSucceededAt: now },
  ]);
  expect(scrapes).toBe(1);
  const { Items } = await table.db.send(
    new QueryCommand({
      TableName: table.name,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: { ":pk": "USER#u1", ":sk": "TRANSACTION#" },
    }),
  );
  expect(Items).toHaveLength(1);
});

it("waits for the answer the Screen API stores, and goes on with it", async () => {
  const id = "c2" as ConnectionId;
  const owner = { userId, connectionId: id };
  const connections = new DynamoDbConnections(table.db, table.name);
  await connections.add(
    newConnection(id, userId, "demo", "x"),
    {
      ciphertext: new Uint8Array(1),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new Uint8Array(1),
    },
    "r2" as RequestId,
  );
  const credentials = new MemoryCredentialsOpener();
  credentials.stored.set(`${userId}/${id}`, {} as Credentials);
  let answered: string | undefined;
  const scraper: Scraper = {
    async scrape(_, answer) {
      answered = await answer({ kind: "oneTimePassword", hint: undefined });
      return ok([]);
    },
  };
  const answers = new DynamoDbChallengeAnswers(table.db, table.name);
  const now = new Date("2026-03-31T00:00:00.000Z");
  const screen = { connections, answers, now: () => now };
  const deps = {
    connections,
    credentials,
    devices: new MemoryRememberedDevices(),
    scraperFor: () => scraper,
    accounts: new DynamoDbAccounts(table.db, table.name),
    keyMacs: memoryKeyMacs,
    balances: new DynamoDbBalances(table.db, table.name),
    transactions: new DynamoDbTransactions(table.db, table.name),
    statements: new DynamoDbStatements(table.db, table.name),
    offsets: new DynamoDbOffsets(table.db, table.name),
    newAccountId,
    newTransactionId: transactionIdFactory(),
    answers,
    images: new MemoryChallengeImages(),
    changes: new MemoryConnectionChanges(),
    newChallengeId: () => "ch1" as ChallengeId,
    now: () => now,
    // The User answers while the sync waits, as the Screen API takes it.
    pause: async () => {
      await answerChallenge(screen, owner, "123456");
    },
    notifiers: [],
  };
  const synced = await syncConnection(deps, owner, {
    id: "run",
    deadline: new Date(now.getTime() + 14 * 60_000),
    trigger: "manual",
  });
  expect(answered).toBe("123456");
  expect(synced).toMatchObject({ status: { kind: "healthy" } });
  expect(deps.changes.published.map((c) => c.status.kind)).toEqual([
    "healthy",
    "awaitingChallenge",
    "healthy",
    "healthy",
  ]);
  expect(await answerChallenge(screen, owner, "654321")).toEqual({
    ok: false,
    error: "noChallenge",
  });
});
