import {
  type ConnectionId,
  dailySyncTime,
  type RequestId,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { type AddConnectionInput, addConnection } from "./add-connection";
import type { CredentialsSealer, SealedCredentials } from "./credentials";
import {
  MemoryConnections,
  MemorySyncSchedules,
  MemorySyncStarter,
} from "./memory";

/** Records what it was asked to seal, and returns a fresh object each time. */
const recordingSealer = () => {
  const calls: {
    args: Parameters<CredentialsSealer["seal"]>;
    sealed: SealedCredentials;
  }[] = [];
  const sealer: CredentialsSealer = {
    async seal(...args) {
      const sealed = {
        ciphertext: new Uint8Array([calls.length]),
        iv: new Uint8Array(12),
        tag: new Uint8Array(16),
        encryptedDataKey: new Uint8Array(1),
      };
      calls.push({ args, sealed });
      return sealed;
    },
  };
  return { sealer, calls };
};

const setup = (offered: "demo"[] = ["demo"]) => {
  const { sealer, calls } = recordingSealer();
  let minted = 0;
  const deps = {
    connections: new MemoryConnections(),
    sealer,
    syncs: new MemorySyncStarter(),
    schedules: new MemorySyncSchedules(),
    offered: new Set(offered),
    newConnectionId: () => `c${++minted}` as ConnectionId,
  };
  return {
    deps,
    sealed: calls,
    add: (overrides: Partial<AddConnectionInput> = {}) =>
      addConnection(deps, { ...input, ...overrides }),
  };
};

const input: AddConnectionInput = {
  userId: "u1" as UserId,
  requestId: "r1" as RequestId,
  institution: "demo",
  name: "給与口座",
  signInMethod: "loginId",
  credentials: { loginId: "taro", password: "s3cret-password" },
};

describe("adding a Connection", () => {
  it("saves a healthy Connection never synced, under an ID it mints", async () => {
    const { deps, add } = setup();
    const connection = {
      id: "c1",
      userId: "u1",
      institution: "demo",
      name: "給与口座",
      status: { kind: "healthy" },
      lastSucceededAt: undefined,
      syncTime: { kind: "automatic" },
    };
    expect(await add()).toEqual({ ok: true, value: connection });
    expect(
      await deps.connections.find(input.userId, "c1" as ConnectionId),
    ).toEqual(connection);
  });

  it("saves the Credentials only as the sealer sealed them, for that Connection", async () => {
    const { deps, sealed, add } = setup();
    await add();
    const [call, ...rest] = sealed;
    expect(rest).toEqual([]);
    expect(call?.args).toEqual([
      { signInMethod: "loginId", values: input.credentials },
      { userId: "u1", connectionId: "c1" },
    ]);
    const [saved] = deps.connections.saved.values();
    expect(saved?.credentials).toBe(call?.sealed);
  });

  it("names the Connection after its Institution when the name is blank", async () => {
    const { add } = setup();
    const result = await add({ name: "  " });
    expect(result.ok && result.value.name).toBe("デモ銀行");
  });

  it("adds nothing more when the same request is sent again, and returns what it added", async () => {
    const { deps, add } = setup();
    const first = await add();
    expect(await add({ name: "別の名前" })).toEqual(first);
    expect(deps.connections.saved.size).toBe(1);
  });

  it("seals nothing when the same request is sent again", async () => {
    const { sealed, add } = setup();
    await add();
    await add();
    expect(sealed).toHaveLength(1);
  });

  it("adds a new Connection when the one the request added was deleted", async () => {
    const { deps, add } = setup();
    await add();
    deps.connections.saved.clear();
    const again = await add();
    expect(again.ok && again.value.id).toBe("c2");
    expect(deps.syncs.started).toHaveLength(2);
  });

  it("starts the first sync when the save it made comes back as a copy", async () => {
    const { deps, add } = setup();
    // As a save whose response was lost reads it back on the SDK's retry.
    const save = deps.connections.add.bind(deps.connections);
    deps.connections.add = async (...args) => {
      const saved = await save(...args);
      return saved === "requestTaken" ? saved : { ...saved };
    };
    await add();
    expect(deps.syncs.started).toEqual([{ userId: "u1", connectionId: "c1" }]);
  });

  it("starts the first sync of the Connection it added, once", async () => {
    const { deps, add } = setup();
    await add();
    await add();
    expect(deps.syncs.started).toEqual([{ userId: "u1", connectionId: "c1" }]);
  });

  it("adds another Connection for another request", async () => {
    const { deps, add } = setup();
    await add();
    const second = await add({ requestId: "r2" as RequestId });
    expect(second.ok && second.value.id).toBe("c2");
    expect(deps.syncs.started).toHaveLength(2);
  });

  it("refuses a request ID sent for something else, and seals, saves and schedules nothing", async () => {
    const { deps, sealed, add } = setup();
    deps.connections.addedBy = async () => "requestTaken";
    expect(await add()).toEqual({ ok: false, error: "invalidRequestId" });
    expect(sealed).toEqual([]);
    expect(deps.connections.saved.size).toBe(0);
    expect(deps.syncs.started).toEqual([]);
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("refuses a request ID that something else took while it was saving", async () => {
    const { deps, add } = setup();
    deps.connections.add = async () => "requestTaken";
    expect(await add()).toEqual({ ok: false, error: "invalidRequestId" });
    expect(deps.syncs.started).toEqual([]);
    expect(deps.schedules.scheduled.size).toBe(0);
  });

  it("keeps the Connection when its first sync fails to start", async () => {
    const { deps, add } = setup();
    deps.syncs.start = async () => {
      throw new Error("Lambda is unavailable");
    };
    expect((await add()).ok).toBe(true);
    expect(deps.connections.saved.size).toBe(1);
  });

  it("schedules the Connection's daily sync at its sync time, once however often it is sent", async () => {
    const { deps, add } = setup();
    const added = await add();
    await add();
    if (!added.ok) throw new Error(added.error);
    expect([...deps.schedules.scheduled]).toEqual([
      ["u1/c1", dailySyncTime(added.value)],
    ]);
  });

  it("fails with the Connection saved when it cannot be scheduled, and a resend schedules it", async () => {
    const { deps, add } = setup();
    const schedule = deps.schedules.schedule.bind(deps.schedules);
    deps.schedules.schedule = async () => {
      throw new Error("Scheduler is unavailable");
    };
    await expect(add()).rejects.toThrow("Scheduler is unavailable");
    expect(deps.connections.saved.size).toBe(1);

    deps.schedules.schedule = schedule;
    expect((await add()).ok).toBe(true);
    expect(deps.schedules.scheduled.size).toBe(1);
    expect(deps.syncs.started).toHaveLength(1);
  });

  it("refuses an Institution this deploy does not offer", async () => {
    const { sealed, add } = setup([]);
    expect(await add()).toEqual({ ok: false, error: "institutionNotOffered" });
    expect(sealed).toEqual([]);
  });

  it.each<[string, Partial<AddConnectionInput>, string]>([
    [
      "an unknown Institution",
      { institution: "toString" },
      "institutionNotOffered",
    ],
    ["a name over the limit", { name: "あ".repeat(51) }, "nameTooLong"],
    [
      "Credentials missing a field",
      { credentials: { loginId: "taro" } },
      "missingCredential",
    ],
    [
      "a Sign-in Method the Institution does not offer",
      { signInMethod: "contract" },
      "unknownSignInMethod",
    ],
    [
      "a Credential over the limit",
      { credentials: { loginId: "taro", password: "x".repeat(257) } },
      "credentialTooLong",
    ],
  ])("refuses %s before sealing anything", async (_, overrides, error) => {
    const { deps, sealed, add } = setup();
    expect(await add(overrides)).toEqual({ ok: false, error });
    expect(sealed).toEqual([]);
    expect(deps.connections.saved.size).toBe(0);
    expect(deps.syncs.started).toEqual([]);
    expect(deps.schedules.scheduled.size).toBe(0);
  });
});
