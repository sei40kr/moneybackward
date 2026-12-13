import {
  type Connection,
  type ConnectionId,
  credentials,
  dailySyncTime,
  newConnection,
  type RequestId,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import {
  MemoryConnections,
  MemorySyncSchedules,
  MemorySyncStarter,
  memorySealer,
} from "./memory";
import { updateCredentials } from "./update-credentials";

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const now = new Date("2026-12-10T00:00:00Z");
const given = { loginId: "taro", password: "new-password" };
const sealable = (values: Record<string, string>) => {
  const checked = credentials("demo", "loginId", values);
  if (!checked.ok) throw new Error(checked.error);
  return checked.value;
};

const setup = (status: Connection["status"] = { kind: "healthy" }) => {
  const deps = {
    connections: new MemoryConnections(),
    sealer: memorySealer,
    syncs: new MemorySyncStarter(),
    schedules: new MemorySyncSchedules(),
    now: () => now,
  };
  const connection = {
    ...newConnection(owner.connectionId, owner.userId, "demo", "給与口座"),
    status,
  };
  deps.connections.saved.set("u1/c1", {
    connection,
    credentials: {
      ciphertext: new Uint8Array([1]),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new Uint8Array(1),
    },
  });
  return {
    deps,
    connection,
    update: (
      requestId = "r1",
      credentials: Record<string, string> = given,
      at = owner,
    ) =>
      updateCredentials(deps, at, {
        requestId: requestId as RequestId,
        signInMethod: "loginId",
        credentials,
      }),
  };
};

describe("updating a Connection's Credentials", () => {
  it("saves them sealed for the Connection, in place of the old ones", async () => {
    const { deps, update } = setup();
    await update();
    expect(deps.connections.saved.get("u1/c1")?.credentials).toEqual(
      await memorySealer.seal(sealable(given), owner),
    );
  });

  it("resumes a Connection paused for rejected Credentials, and starts a sync at once", async () => {
    const { deps, update } = setup({
      kind: "paused",
      reason: "credentialsRejected",
    });
    const result = await update();
    expect(result.ok && result.value.status).toEqual({ kind: "healthy" });
    expect(
      (await deps.connections.find(owner.userId, owner.connectionId))?.status,
    ).toEqual({ kind: "healthy" });
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("keeps a failure the Credentials did not cause, for the sync to settle", async () => {
    const { deps, update } = setup({ kind: "failing", reason: "siteChanged" });
    const result = await update();
    expect(result.ok && result.value.status).toEqual({
      kind: "failing",
      reason: "siteChanged",
    });
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("keeps the Connection's daily schedule", async () => {
    const { deps, connection, update } = setup();
    await update();
    expect([...deps.schedules.scheduled]).toEqual([
      ["u1/c1", dailySyncTime(connection)],
    ]);
  });

  it("replaces nothing more and starts no second sync when the same request is sent again", async () => {
    const { deps, update } = setup({
      kind: "paused",
      reason: "credentialsRejected",
    });
    await update();
    const saved = deps.connections.saved.get("u1/c1");
    const again = await update("r1", { loginId: "taro", password: "other" });
    expect(again.ok && again.value.status).toEqual({ kind: "healthy" });
    expect(deps.connections.saved.get("u1/c1")).toEqual(saved);
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("refuses a request ID sent for something else, saving nothing", async () => {
    const { deps, update } = setup({
      kind: "paused",
      reason: "credentialsRejected",
    });
    deps.connections.requests.set("u1/r1", {
      kind: "added",
      id: "c0" as ConnectionId,
    });
    const saved = deps.connections.saved.get("u1/c1");
    expect(await update()).toEqual({ ok: false, error: "invalidRequestId" });
    expect(deps.connections.saved.get("u1/c1")).toEqual(saved);
    expect(deps.syncs.started).toEqual([]);
  });

  it("keeps the time the User chose for a schedule there already", async () => {
    const { deps, update } = setup();
    await deps.schedules.reschedule(owner, { hour: 21, minute: 0 });
    await update();
    expect(deps.schedules.scheduled.get("u1/c1")).toEqual({
      hour: 21,
      minute: 0,
    });
  });

  it("refuses a Connection the User deleted, even for a request sent again, and schedules nothing", async () => {
    const { deps, update } = setup();
    await update();
    await deps.schedules.unschedule(owner);
    await deps.connections.startDeletion(owner.userId, owner.connectionId, now);
    expect(await update()).toEqual({ ok: false, error: "deleting" });
    expect(await update("r2")).toEqual({ ok: false, error: "deleting" });
    expect(deps.schedules.scheduled.size).toBe(0);
    expect(deps.syncs.started).toEqual([owner]);
  });

  it("refuses while a sync holds the Connection, which signs in with the old Credentials", async () => {
    const { deps, update } = setup();
    deps.connections.leases.set("u1/c1", {
      token: "run",
      expiresAt: new Date(now.getTime() + 60_000),
    });
    expect(await update()).toEqual({ ok: false, error: "syncing" });
    expect(deps.syncs.started).toEqual([]);
  });

  it("goes ahead once a sync's lease has expired", async () => {
    const { deps, update } = setup();
    deps.connections.leases.set("u1/c1", { token: "run", expiresAt: now });
    expect((await update()).ok).toBe(true);
  });

  it("refuses a Connection that is not the User's", async () => {
    const { deps, update } = setup();
    const other = { ...owner, userId: "u2" as UserId };
    expect(await update("r1", given, other)).toEqual({
      ok: false,
      error: "connectionNotFound",
    });
    expect(deps.syncs.started).toEqual([]);
  });

  it.each([
    ["Credentials missing a field", { loginId: "taro" }, "missingCredential"],
    [
      "a field the Institution does not ask for",
      { ...given, pin: "1234" },
      "unknownCredential",
    ],
    [
      "a Credential over the limit",
      { loginId: "taro", password: "x".repeat(257) },
      "credentialTooLong",
    ],
  ])("refuses %s and keeps the old ones", async (_, credentials, error) => {
    const { deps, update } = setup();
    const saved = deps.connections.saved.get("u1/c1");
    expect(await update("r1", credentials)).toEqual({ ok: false, error });
    expect(deps.connections.saved.get("u1/c1")).toEqual(saved);
  });

  it("keeps the new Credentials when the sync fails to start", async () => {
    const { deps, update } = setup();
    deps.syncs.start = async () => {
      throw new Error("Lambda is unavailable");
    };
    expect((await update()).ok).toBe(true);
  });
});
