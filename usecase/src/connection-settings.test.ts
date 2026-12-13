import {
  type ConnectionId,
  newConnection,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { changeConnectionSettings } from "./connection-settings";
import { MemoryConnections, MemorySyncSchedules } from "./memory";

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };

const setup = () => {
  const deps = {
    connections: new MemoryConnections(),
    schedules: new MemorySyncSchedules(),
  };
  const connection = newConnection(
    owner.connectionId,
    owner.userId,
    "demo",
    "給与口座",
  );
  deps.connections.saved.set("u1/c1", {
    connection,
    credentials: {
      ciphertext: new Uint8Array([1]),
      iv: new Uint8Array(12),
      tag: new Uint8Array(16),
      encryptedDataKey: new Uint8Array(1),
    },
  });
  return { deps, connection };
};

describe("changing a Connection's settings", () => {
  it("saves the name and sync time, and moves the schedule there", async () => {
    const { deps, connection } = setup();
    const syncTime = { kind: "chosen", at: { hour: 21, minute: 0 } } as const;
    const result = await changeConnectionSettings(deps, owner, {
      name: "生活費用",
      syncTime,
    });
    expect(result).toEqual({
      ok: true,
      value: { ...connection, name: "生活費用", syncTime },
    });
    expect(
      await deps.connections.find(owner.userId, owner.connectionId),
    ).toEqual({ ...connection, name: "生活費用", syncTime });
    expect([...deps.schedules.scheduled]).toEqual([
      ["u1/c1", { hour: 21, minute: 0 }],
    ]);
  });

  it("moves the schedule when the same settings are sent again after it failed to move", async () => {
    const { deps } = setup();
    const settings = {
      name: "生活費用",
      syncTime: { kind: "chosen", at: { hour: 21, minute: 0 } } as const,
    };
    const reschedule = deps.schedules.reschedule.bind(deps.schedules);
    deps.schedules.reschedule = () => Promise.reject(new Error("throttled"));
    await expect(
      changeConnectionSettings(deps, owner, settings),
    ).rejects.toThrow();
    expect(deps.schedules.scheduled.size).toBe(0);

    deps.schedules.reschedule = reschedule;
    expect((await changeConnectionSettings(deps, owner, settings)).ok).toBe(
      true,
    );
    expect([...deps.schedules.scheduled]).toEqual([
      ["u1/c1", { hour: 21, minute: 0 }],
    ]);
  });

  it("keeps the status a sync saved meanwhile", async () => {
    const { deps, connection } = setup();
    const saved = deps.connections.saved.get("u1/c1");
    if (!saved) throw new Error("not saved");
    const save = deps.connections.saveSettings.bind(deps.connections);
    deps.connections.saveSettings = async (changed) => {
      saved.connection = {
        ...saved.connection,
        status: { kind: "failing", reason: "siteChanged" },
      };
      return save(changed);
    };
    await changeConnectionSettings(deps, owner, {
      name: "生活費用",
      syncTime: connection.syncTime,
    });
    expect(
      (await deps.connections.find(owner.userId, owner.connectionId))?.status,
    ).toEqual({ kind: "failing", reason: "siteChanged" });
  });

  it.each([
    [
      "a name over the limit",
      { name: "あ".repeat(51), syncTime: { kind: "automatic" } as const },
      "nameTooLong",
    ],
    [
      "a time no day has",
      {
        name: "x",
        syncTime: { kind: "chosen", at: { hour: 25, minute: 0 } } as const,
      },
      "invalidSyncTime",
    ],
  ])("refuses %s and saves nothing", async (_, settings, error) => {
    const { deps, connection } = setup();
    expect(await changeConnectionSettings(deps, owner, settings)).toEqual({
      ok: false,
      error,
    });
    expect(
      await deps.connections.find(owner.userId, owner.connectionId),
    ).toEqual(connection);
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("refuses a Connection the User deleted, and moves no schedule", async () => {
    const { deps } = setup();
    await deps.connections.startDeletion(
      owner.userId,
      owner.connectionId,
      new Date(),
    );
    expect(
      await changeConnectionSettings(deps, owner, {
        name: "x",
        syncTime: { kind: "chosen", at: { hour: 21, minute: 0 } },
      }),
    ).toEqual({ ok: false, error: "deleting" });
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("refuses when the User deletes it between the read and the write", async () => {
    const { deps } = setup();
    const save = deps.connections.saveSettings.bind(deps.connections);
    deps.connections.saveSettings = async (changed) => {
      await deps.connections.startDeletion(
        owner.userId,
        owner.connectionId,
        new Date(),
      );
      return save(changed);
    };
    expect(
      await changeConnectionSettings(deps, owner, {
        name: "x",
        syncTime: { kind: "automatic" },
      }),
    ).toEqual({ ok: false, error: "deleting" });
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("refuses a Connection that is not the User's", async () => {
    const { deps } = setup();
    expect(
      await changeConnectionSettings(
        deps,
        { ...owner, userId: "u2" as UserId },
        { name: "x", syncTime: { kind: "automatic" } },
      ),
    ).toEqual({ ok: false, error: "connectionNotFound" });
  });
});
