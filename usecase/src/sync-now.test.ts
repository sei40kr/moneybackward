import {
  type ConnectionId,
  dailySyncTime,
  failSync,
  newConnection,
  type SyncFailure,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it, vi } from "vitest";
import {
  MemoryConnections,
  MemorySyncSchedules,
  MemorySyncStarter,
} from "./memory";
import { syncNow } from "./sync-now";

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const key = "u1/c1";
const now = new Date("2026-12-10T12:00:00Z");
const created = newConnection(owner.connectionId, owner.userId, "demo", "");

function setup(failure?: SyncFailure) {
  const connection = failure ? failSync(created, failure) : created;
  const deps = {
    connections: new MemoryConnections(),
    syncs: new MemorySyncStarter(),
    schedules: new MemorySyncSchedules(),
    now: () => now,
  };
  deps.connections.saved.set(key, {
    connection,
    credentials: {
      ciphertext: new Uint8Array(),
      iv: new Uint8Array(),
      tag: new Uint8Array(),
      encryptedDataKey: new Uint8Array(),
    },
  });
  return { deps, connection, syncNow: () => syncNow(deps, owner) };
}

describe("syncing a Connection now", () => {
  it.each<[string, SyncFailure | undefined]>([
    ["a healthy Connection", undefined],
    ["a failing one", "institutionUnavailable"],
    ["one paused for consent", "consentRequired"],
  ])("starts a sync of %s and returns it", async (_, failure) => {
    const { deps, connection, syncNow } = setup(failure);
    expect(await syncNow()).toEqual({ ok: true, value: connection });
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("schedules a Connection saved without a schedule", async () => {
    const { deps, syncNow } = setup();
    await syncNow();
    expect([...deps.schedules.scheduled]).toEqual([
      [key, dailySyncTime(created)],
    ]);
  });

  it("keeps the time of a schedule there already", async () => {
    const { deps, syncNow } = setup();
    await deps.schedules.reschedule(owner, { hour: 21, minute: 0 });
    await syncNow();
    expect(deps.schedules.scheduled.get(key)).toEqual({ hour: 21, minute: 0 });
  });

  it("refuses a Connection the User deleted, and schedules nothing", async () => {
    const { deps, syncNow } = setup();
    await deps.connections.startDeletion(owner.userId, owner.connectionId, now);
    expect(await syncNow()).toEqual({ ok: false, error: "deleting" });
    expect(deps.syncs.started).toEqual([]);
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("still starts the sync when the schedule cannot be made", async () => {
    const { deps, syncNow } = setup();
    deps.schedules.schedule = async () => {
      throw new Error("Scheduler is unavailable");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await syncNow()).ok).toBe(true);
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("starts again once the lease of a sync that died has expired", async () => {
    const { deps, syncNow } = setup();
    deps.connections.leases.set(key, { token: "dead", expiresAt: now });
    expect((await syncNow()).ok).toBe(true);
  });

  it.each<[string, (deps: ReturnType<typeof setup>["deps"]) => void, string]>([
    [
      "a Connection the User does not have",
      (deps) => deps.connections.saved.clear(),
      "connectionNotFound",
    ],
    [
      "a Connection a sync holds",
      (deps) =>
        deps.connections.leases.set(key, {
          token: "run",
          expiresAt: new Date(now.getTime() + 1),
        }),
      "syncing",
    ],
  ])("refuses %s", async (_, arrange, error) => {
    const { deps, syncNow } = setup();
    arrange(deps);
    expect(await syncNow()).toEqual({ ok: false, error });
    expect(deps.syncs.started).toEqual([]);
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("refuses a Connection whose Credentials were rejected", async () => {
    const { deps, syncNow } = setup("credentialsRejected");
    expect(await syncNow()).toEqual({
      ok: false,
      error: "credentialsRejected",
    });
    expect(deps.syncs.started).toEqual([]);
  });
});
