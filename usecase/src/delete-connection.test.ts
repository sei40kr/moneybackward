import {
  type AccountId,
  type ChallengeId,
  type ConnectionId,
  newChallenge,
  newConnection,
  type RequestId,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import {
  deleteConnection,
  finishDeletion,
  giveUpDeletion,
} from "./delete-connection";
import {
  MemoryChallengeAnswers,
  MemoryChallengeImages,
  MemoryConnections,
  MemoryDeletionStarter,
  MemoryNotifier,
  MemorySyncSchedules,
  memoryRecords,
} from "./memory";

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const now = new Date("2026-12-10T00:00:00Z");
const sealed = {
  ciphertext: new Uint8Array([1]),
  iv: new Uint8Array(12),
  tag: new Uint8Array(16),
  encryptedDataKey: new Uint8Array(1),
};

/** The User's Connection c1 with everything under it, and another Connection c2 beside it. */
const setup = async () => {
  const deps = {
    connections: new MemoryConnections(),
    schedules: new MemorySyncSchedules(),
    deletions: new MemoryDeletionStarter(),
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    ...memoryRecords(),
    now: () => now,
    notifier: new MemoryNotifier(),
    notifiers: [] as MemoryNotifier[],
  };
  deps.notifiers.push(deps.notifier);
  for (const id of ["c1", "c2"] as ConnectionId[]) {
    const at = { userId: owner.userId, connectionId: id };
    await deps.connections.add(
      newConnection(id, owner.userId, "demo", id),
      sealed,
      `r-${id}` as RequestId,
    );
    await deps.schedules.schedule(at, { hour: 6, minute: 0 });
    await deps.accounts.save(owner.userId, {
      id: `a-${id}` as AccountId,
      connectionId: id,
      institutionKeyMac: "mac",
      kind: "bank",
      name: "普通預金",
    });
    const challenge = newChallenge(
      `ch-${id}` as ChallengeId,
      { kind: "captcha", hint: undefined },
      now,
      new Date(now.getTime() + 600_000),
    );
    await deps.answers.give(at, challenge, { kind: "skipped" });
    await deps.images.put(at, challenge, {
      bytes: new Uint8Array([1]),
      contentType: "image/png",
    });
  }
  return deps;
};
type Deps = Awaited<ReturnType<typeof setup>>;

const status = async (deps: Deps) =>
  (await deps.connections.find(owner.userId, owner.connectionId))?.status;

/** What is left of each Connection, by ID. */
const left = (deps: Deps) => ({
  connections: [...deps.connections.saved.keys()],
  requests: [...deps.connections.requests.keys()],
  schedules: [...deps.schedules.scheduled.keys()],
  answers: deps.answers.size,
  images: [...deps.images.stored.keys()],
  accounts: [...deps.accounts.saved.keys()],
});

const onlyC2 = {
  connections: ["u1/c2"],
  requests: ["u1/r-c2"],
  schedules: ["u1/c2"],
  answers: 1,
  images: ["u1/c2/ch-c2/0"],
  accounts: ["u1/a-c2"],
};

describe("deleting a Connection", () => {
  it("marks it deleting, deletes its schedule and starts the run, and returns at once", async () => {
    const deps = await setup();
    expect(await deleteConnection(deps, owner)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await status(deps)).toEqual({ kind: "deleting", since: now });
    expect(deps.schedules.scheduled.has("u1/c1")).toBe(false);
    expect(deps.deletions.started).toEqual([owner]);
    // The run deletes the rest; until then it is all there.
    expect(left(deps).accounts).toEqual(["u1/a-c1", "u1/a-c2"]);
  });

  it("keeps any sync from starting, and nothing of it from changing", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    const lease = { token: "run", expiresAt: new Date(now.getTime() + 1) };
    expect(
      await deps.connections.startSync(
        owner.userId,
        owner.connectionId,
        lease,
        now,
      ),
    ).toBeUndefined();
    const found = await deps.connections.find(owner.userId, owner.connectionId);
    if (!found) throw new Error("not found");
    expect(await deps.connections.saveSettings(found)).toBe("deleting");
  });

  it("refuses while a sync holds it, and changes nothing", async () => {
    const deps = await setup();
    deps.connections.leases.set("u1/c1", {
      token: "run",
      expiresAt: new Date(now.getTime() + 1),
    });
    expect(await deleteConnection(deps, owner)).toEqual({
      ok: false,
      error: "syncing",
    });
    expect(await status(deps)).toEqual({ kind: "healthy" });
    expect(deps.schedules.scheduled.has("u1/c1")).toBe(true);
    expect(deps.deletions.started).toEqual([]);
  });

  it("saves that it failed when the run cannot start, for the User to delete it again", async () => {
    const deps = await setup();
    const start = deps.deletions.start.bind(deps.deletions);
    deps.deletions.start = async () => {
      throw new Error("Lambda is unavailable");
    };
    await expect(deleteConnection(deps, owner)).rejects.toThrow();
    expect(await status(deps)).toEqual({ kind: "deletionFailed" });

    deps.deletions.start = start;
    expect((await deleteConnection(deps, owner)).ok).toBe(true);
    expect(await status(deps)).toEqual({ kind: "deleting", since: now });
    expect(deps.deletions.started).toEqual([owner]);
  });

  it("succeeds for one that is gone, starting nothing", async () => {
    const deps = await setup();
    deps.connections.saved.delete("u1/c1");
    expect((await deleteConnection(deps, owner)).ok).toBe(true);
    expect(deps.deletions.started).toEqual([]);
  });
});

describe("the run that deletes a Connection", () => {
  it("deletes it with everything under it, and nothing of another", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    await finishDeletion(deps, owner);
    expect(left(deps)).toEqual(onlyC2);
  });

  it("finishes, run again, a deletion that stopped partway", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    const remove = deps.accounts.remove.bind(deps.accounts);
    deps.accounts.remove = async () => {
      throw new Error("DynamoDB is unavailable");
    };
    await expect(finishDeletion(deps, owner)).rejects.toThrow();
    // The Connection is still there for the next run to find the rest by.
    expect(left(deps).connections).toEqual(["u1/c1", "u1/c2"]);

    deps.accounts.remove = remove;
    await finishDeletion(deps, owner);
    expect(left(deps)).toEqual(onlyC2);
  });

  it("deletes a schedule repaired while it ran", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    await deps.schedules.schedule(owner, { hour: 6, minute: 0 });
    await finishDeletion(deps, owner);
    expect(left(deps).schedules).toEqual(["u1/c2"]);
  });

  it("leaves a Connection the User has not deleted as it is", async () => {
    const deps = await setup();
    await finishDeletion(deps, owner);
    expect(left(deps).connections).toEqual(["u1/c1", "u1/c2"]);
    expect(left(deps).accounts).toEqual(["u1/a-c1", "u1/a-c2"]);
  });

  it("gives up on a deleting Connection alone, for the User to delete it again", async () => {
    const deps = await setup();
    await giveUpDeletion(deps, owner);
    expect(await status(deps)).toEqual({ kind: "healthy" });
    await deleteConnection(deps, owner);
    await giveUpDeletion(deps, owner);
    expect(await status(deps)).toEqual({ kind: "deletionFailed" });
    // An operator's resend of the run finishes it.
    await finishDeletion(deps, owner);
    expect(left(deps)).toEqual(onlyC2);
  });

  it("tells the User once that the deletion failed", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    await giveUpDeletion(deps, owner);
    await giveUpDeletion(deps, owner);
    expect(deps.notifier.sent).toEqual([
      {
        connection: { id: "c1", userId: "u1", name: "c1", institution: "demo" },
        about: { kind: "deletionFailed" },
      },
    ]);
  });

  it("tells the User nothing of a Connection that is not deleting", async () => {
    const deps = await setup();
    await giveUpDeletion(deps, owner);
    expect(deps.notifier.sent).toEqual([]);
  });

  it("throws nothing when it cannot save that the deletion failed", async () => {
    const deps = await setup();
    await deleteConnection(deps, owner);
    deps.connections.failDeletion = () =>
      Promise.reject(new Error("throttled"));
    await expect(giveUpDeletion(deps, owner)).resolves.toBeUndefined();
    expect(await status(deps)).toEqual({ kind: "deleting", since: now });
  });
});
