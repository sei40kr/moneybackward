import {
  type ConnectionId,
  newConnection,
  type RequestId,
  startDeletion,
  type UserId,
} from "@moneybackward/domain";
import {
  MemoryChallengeAnswers,
  MemoryChallengeImages,
  MemoryConnections,
  MemoryNotifier,
  MemorySyncSchedules,
  memoryRecords,
} from "@moneybackward/usecase/memory";
import { expect, it } from "vitest";
import {
  handleConnectionDeletion,
  handleDeletionGaveUp,
} from "./connection-deletion";

const run = { userId: "u1", connectionId: "c1" };

const setup = async () => {
  const deps = {
    connections: new MemoryConnections(),
    schedules: new MemorySyncSchedules(),
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    ...memoryRecords(),
    notifier: new MemoryNotifier(),
    notifiers: [] as MemoryNotifier[],
  };
  deps.notifiers.push(deps.notifier);
  const connection = newConnection(
    "c1" as ConnectionId,
    "u1" as UserId,
    "demo",
    "",
  );
  await deps.connections.add(
    startDeletion(connection, new Date()),
    {
      ciphertext: new Uint8Array([1]),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new Uint8Array(1),
    },
    "r1" as RequestId,
  );
  return deps;
};

it("deletes the Connection a run is invoked for", async () => {
  const deps = await setup();
  await handleConnectionDeletion(run, deps);
  expect(deps.connections.saved.size).toBe(0);
  expect(deps.connections.requests.size).toBe(0);
});

it("saves that the deletion failed once Lambda stops retrying the run, and tells the User", async () => {
  const deps = await setup();
  // The record Lambda sends an on-failure destination, trimmed to what the handler reads.
  await handleDeletionGaveUp(
    {
      requestPayload: run,
      // @ts-expect-error: the rest of Lambda's record, which the handler ignores.
      requestContext: {
        condition: "RetriesExhausted",
        approximateInvokeCount: 3,
      },
    },
    deps,
  );
  expect(
    (await deps.connections.find("u1" as UserId, "c1" as ConnectionId))?.status,
  ).toEqual({ kind: "deletionFailed" });
  expect(deps.notifier.sent.map(({ about }) => about)).toEqual([
    { kind: "deletionFailed" },
  ]);
});

it("drops a record of its own failure, which would otherwise nest without end", async () => {
  const deps = await setup();
  await handleDeletionGaveUp(
    // @ts-expect-error: the rest of Lambda's records, which the handler ignores.
    { requestPayload: { requestPayload: run, requestContext: {} } },
    deps,
  );
  expect(
    (await deps.connections.find("u1" as UserId, "c1" as ConnectionId))?.status
      .kind,
  ).toBe("deleting");
});
