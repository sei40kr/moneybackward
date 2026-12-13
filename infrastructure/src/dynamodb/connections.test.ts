import { DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  type ChallengeId,
  type Connection,
  type ConnectionId,
  newChallenge,
  newConnection,
  raiseChallenge,
  type RequestId,
  succeedSync,
  updateCredentials,
  type UserId,
} from "@moneybackward/domain";
import type { SealedCredentials } from "@moneybackward/usecase";
import { describe, expect, it, vi } from "vitest";
import { DynamoDbConnections } from "./connections";
import { connectionToItem, credentialsToItem, requestToItem } from "./items";
import { localTable } from "./local";

const table = localTable();
const connections = new DynamoDbConnections(table.db, table.name);
const user = "u1" as UserId;

const sealed = (n: number): SealedCredentials => ({
  ciphertext: new Uint8Array([n, n, n]),
  iv: new Uint8Array(12).fill(n),
  tag: new Uint8Array(16).fill(n),
  encryptedDataKey: new Uint8Array([n]),
});
const connection = (id: string, name = "給与口座") =>
  newConnection(id as ConnectionId, user, "demo", name);

const item = async (sk: string) =>
  (
    await table.db.send(
      new GetCommand({
        TableName: table.name,
        Key: { PK: `USER#${user}`, SK: sk },
      }),
    )
  ).Item;
const rawPut = (Item: Record<string, unknown>) =>
  table.db.send(new PutCommand({ TableName: table.name, Item }));

/** Adds under a request of its own. */
const add = (added: Connection, credentials: SealedCredentials) =>
  connections.add(added, credentials, `request-${added.id}` as RequestId);

describe("DynamoDbConnections", () => {
  it("finds a Connection it added, saved with its sealed Credentials and its request", async () => {
    const added = connection("c1");
    const before = Math.floor(Date.now() / 1000);
    expect(await connections.add(added, sealed(1), "r1" as RequestId)).toEqual(
      added,
    );
    expect(await connections.find(user, added.id)).toEqual(added);
    expect(await item("CREDENTIALS#c1")).toEqual({
      PK: "USER#u1",
      SK: "CREDENTIALS#c1",
      type: "Credentials",
      ...sealed(1),
    });
    const request = await item("REQUEST#r1");
    expect(request).toMatchObject({
      type: "Request",
      kind: "Connection",
      id: "c1",
    });
    expect(request?.deleteAfter).toBeGreaterThanOrEqual(before + 86_400);
    expect(request?.deleteAfter).toBeLessThanOrEqual(before + 86_401);
  });

  it("returns the first send's Connection when the same request is sent again, and saves nothing", async () => {
    const first = connection("c2", "first");
    await connections.add(first, sealed(1), "r2" as RequestId);
    expect(
      await connections.add(
        connection("c2b", "second"),
        sealed(2),
        "r2" as RequestId,
      ),
    ).toEqual(first);
    expect(await item("CONNECTION#c2b")).toBeUndefined();
    expect(await item("CREDENTIALS#c2b")).toBeUndefined();
  });

  it("saves one Connection when sends of the same request race", async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        connections.add(
          connection(`c3-${n}`, `send ${n}`),
          sealed(n),
          "r3" as RequestId,
        ),
      ),
    );
    const [winner, ...others] = results;
    if (!winner || winner === "requestTaken")
      throw new Error("No Connection saved");
    for (const result of others)
      expect(result).toMatchObject({ id: winner.id });
    // The stored Credentials are the ones sent with the stored Connection.
    const n = Number(winner.name.replace("send ", ""));
    expect((await item(`CREDENTIALS#c3-${n}`))?.ciphertext).toEqual(
      sealed(n).ciphertext,
    );
    for (const other of [1, 2, 3, 4, 5].filter((m) => m !== n)) {
      expect(await item(`CONNECTION#c3-${other}`)).toBeUndefined();
      expect(await item(`CREDENTIALS#c3-${other}`)).toBeUndefined();
    }
  });

  it("saves neither Credentials nor the request when the Connection cannot be saved", async () => {
    await rawPut(connectionToItem(connection("c4", "already here")));
    await expect(
      connections.add(connection("c4"), sealed(1), "r4" as RequestId),
    ).rejects.toThrow();
    expect(await item("CREDENTIALS#c4")).toBeUndefined();
    expect(await item("REQUEST#r4")).toBeUndefined();
  });

  it("saves no Connection when its Credentials cannot be saved", async () => {
    await rawPut(
      credentialsToItem(
        { userId: user, connectionId: "c5" as ConnectionId },
        sealed(9),
      ),
    );
    await expect(
      connections.add(connection("c5"), sealed(1), "r5" as RequestId),
    ).rejects.toThrow();
    expect(await item("CONNECTION#c5")).toBeUndefined();
    expect(await item("REQUEST#r5")).toBeUndefined();
    expect((await item("CREDENTIALS#c5"))?.ciphertext).toEqual(
      sealed(9).ciphertext,
    );
  });

  it("finds what an earlier send of the request added", async () => {
    const added = connection("c8");
    const request = "r8" as RequestId;
    expect(await connections.addedBy(user, request)).toBeUndefined();
    await connections.add(added, sealed(1), request);
    expect(await connections.addedBy(user, request)).toEqual(added);
    expect(await connections.addedBy("u2" as UserId, request)).toBeUndefined();
  });

  it("adds a new Connection when the one the request added was deleted", async () => {
    const request = "r9" as RequestId;
    await connections.add(connection("c9"), sealed(1), request);
    await table.db.send(
      new DeleteCommand({
        TableName: table.name,
        Key: { PK: `USER#${user}`, SK: "CONNECTION#c9" },
      }),
    );
    expect(await connections.addedBy(user, request)).toBeUndefined();
    const again = connection("c9b");
    expect(await connections.add(again, sealed(2), request)).toEqual(again);
    expect(await connections.addedBy(user, request)).toEqual(again);
  });

  it("says at once that a request ID taken for something else is taken, and saves nothing", async () => {
    const request = "r10" as RequestId;
    await rawPut(
      requestToItem(
        user,
        request,
        { kind: "CredentialsReplaced", id: "c1" as ConnectionId },
        new Date(),
      ),
    );
    expect(await connections.addedBy(user, request)).toBe("requestTaken");
    const send = vi.spyOn(table.db, "send");
    try {
      expect(await connections.add(connection("c10"), sealed(1), request)).toBe(
        "requestTaken",
      );
      // The write, and one read of the request: no retry.
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      send.mockRestore();
    }
    expect(await item("CONNECTION#c10")).toBeUndefined();
    expect(await item("CREDENTIALS#c10")).toBeUndefined();
  });

  it("finds no Connection of another User under the same ID", async () => {
    await add(connection("c6"), sealed(1));
    expect(
      await connections.find("u2" as UserId, "c6" as ConnectionId),
    ).toBeUndefined();
  });

  it("keeps each User's requests apart", async () => {
    const other = newConnection(
      "c7" as ConnectionId,
      "u2" as UserId,
      "demo",
      "c7",
    );
    await connections.add(connection("c6b"), sealed(1), "r7" as RequestId);
    expect(await connections.add(other, sealed(1), "r7" as RequestId)).toEqual(
      other,
    );
  });

  it("lists the User's Connections alone, in ID order, without their Credentials", async () => {
    const lister = "u-list" as UserId;
    const own = (id: string) =>
      newConnection(id as ConnectionId, lister, "demo", id);
    for (const id of ["c2", "c1"]) await add(own(id), sealed(1));
    await add(
      newConnection("c3" as ConnectionId, "u-other" as UserId, "demo", "c3"),
      sealed(1),
    );
    expect(await connections.list(lister)).toEqual([
      { connection: own("c1") },
      { connection: own("c2") },
    ]);
    expect(await connections.list("u-none" as UserId)).toEqual([]);
  });
});

describe("a sync lease", () => {
  const at = (iso: string) => new Date(`2026-03-01T${iso}Z`);
  const lease = (token: string, until: string) => ({
    token,
    expiresAt: at(until),
  });

  it("goes to one sync at a time until it expires", async () => {
    const added = connection("c10");
    await add(added, sealed(10));
    expect(
      await connections.startSync(
        user,
        added.id,
        lease("a", "00:16:00.000"),
        at("00:00:00.000"),
      ),
    ).toEqual(added);
    expect(
      await connections.startSync(
        user,
        added.id,
        lease("b", "00:17:00.000"),
        at("00:01:00.000"),
      ),
    ).toBe("busy");
    expect(
      await connections.startSync(
        user,
        added.id,
        lease("c", "00:32:00.000"),
        at("00:16:00.000"),
      ),
    ).toEqual(added);
    // The expired holder can no longer end the sync; the new one can.
    expect(await connections.endSync(added, "a")).toBe(false);
    expect(await connections.endSync(added, "c")).toBe(true);
    expect(
      await connections.startSync(
        user,
        added.id,
        lease("d", "00:33:00.000"),
        at("00:17:00.000"),
      ),
    ).toEqual(added);
  });

  it("is found and listed with its Connection until the sync ends", async () => {
    const added = connection("c13");
    await add(added, sealed(13));
    expect(await connections.findWithLease(user, added.id)).toEqual({
      connection: added,
    });
    await connections.startSync(
      user,
      added.id,
      lease("a", "00:16:00.000"),
      at("00:00:00.000"),
    );
    const held = { connection: added, lease: lease("a", "00:16:00.000") };
    expect(await connections.findWithLease(user, added.id)).toEqual(held);
    expect(await connections.list(user)).toContainEqual(held);
    await connections.endSync(added, "a");
    expect(await connections.findWithLease(user, added.id)).toEqual({
      connection: added,
    });
    expect(
      await connections.findWithLease(user, "c14" as ConnectionId),
    ).toBeUndefined();
  });

  it("is not taken for a Connection that does not exist, nor creates one", async () => {
    expect(
      await connections.startSync(
        user,
        "c11" as ConnectionId,
        lease("a", "00:16:00.000"),
        at("00:00:00.000"),
      ),
    ).toBeUndefined();
    expect(await connections.find(user, "c11" as ConnectionId)).toBeUndefined();
  });

  it("ends by saving the status and lastSucceededAt alone", async () => {
    const added = connection("c12");
    await add(added, sealed(12));
    await connections.startSync(
      user,
      added.id,
      lease("a", "00:16:00.000"),
      at("00:00:00.000"),
    );
    // Renamed while the sync ran.
    await table.db.send(
      new PutCommand({
        TableName: table.name,
        Item: {
          ...connectionToItem(added),
          name: "生活費",
          syncLease: { token: "a", expiresAt: "2026-03-01T00:16:00.000Z" },
        },
      }),
    );
    const synced = succeedSync(
      { ...added, name: "古い名前" },
      at("00:05:00.000"),
    );
    expect(await connections.endSync(synced, "a")).toBe(true);
    expect(await connections.find(user, added.id)).toEqual({
      ...synced,
      name: "生活費",
    });
    expect(await item("CONNECTION#c12")).not.toHaveProperty("syncLease");
  });

  it("saves the status of a sync still running, and only while it holds the lease", async () => {
    const added = connection("c15");
    await add(added, sealed(15));
    await connections.startSync(
      user,
      added.id,
      lease("a", "00:16:00.000"),
      at("00:00:00.000"),
    );
    const waiting = raiseChallenge(
      { ...added, name: "古い名前" },
      newChallenge(
        "ch1" as ChallengeId,
        { kind: "oneTimePassword", hint: "SMS" },
        at("00:01:00.000"),
        at("00:14:00.000"),
      ),
    );
    expect(await connections.saveSyncStatus(waiting, "b")).toBe(false);
    expect(await connections.find(user, added.id)).toEqual(added);
    expect(await connections.saveSyncStatus(waiting, "a")).toBe(true);
    expect(await connections.findWithLease(user, added.id)).toEqual({
      connection: { ...added, status: waiting.status },
      lease: lease("a", "00:16:00.000"),
    });
  });

  it("ends saving nothing once the Connection is removed", async () => {
    const added = connection("c13");
    await add(added, sealed(13));
    await connections.startSync(
      user,
      added.id,
      lease("a", "00:16:00.000"),
      at("00:00:00.000"),
    );
    await table.db.send(
      new DeleteCommand({
        TableName: table.name,
        Key: { PK: "USER#u1", SK: "CONNECTION#c13" },
      }),
    );
    expect(
      await connections.endSync(succeedSync(added, at("00:05:00.000")), "a"),
    ).toBe(false);
    expect(await connections.find(user, added.id)).toBeUndefined();
  });

  it("saves the failure the User was told of, and forgets it on success", async () => {
    const added = connection("c16");
    await add(added, sealed(16));
    const run = async (token: string, ended: Connection) => {
      await connections.startSync(
        user,
        added.id,
        lease(token, "00:16:00.000"),
        at("00:00:00.000"),
      );
      expect(await connections.endSync(ended, token)).toBe(true);
      expect(await connections.find(user, added.id)).toEqual(ended);
    };
    const failed: Connection = {
      ...added,
      status: { kind: "failing", reason: "institutionUnavailable" },
      notifiedFailure: "siteChanged",
    };
    await run("a", failed);
    await run("b", succeedSync(failed, at("00:05:00.000")));
    expect(await item("CONNECTION#c16")).not.toHaveProperty("notifiedFailure");
  });
});

describe("a Connection saved before Connections had a sync time", () => {
  const old = "u-old" as UserId;
  const id = "c-old" as ConnectionId;
  const expected = newConnection(id, old, "demo", "給与口座");

  it("reads as automatic, listed, found and synced", async () => {
    await rawPut({
      PK: "USER#u-old",
      SK: "CONNECTION#c-old",
      type: "Connection",
      institution: "demo",
      name: "給与口座",
      status: { kind: "healthy" },
    });
    expect(await connections.list(old)).toEqual([{ connection: expected }]);
    expect(await connections.find(old, id)).toEqual(expected);
    expect(await connections.findWithLease(old, id)).toEqual({
      connection: expected,
    });

    const lease = {
      token: "run",
      expiresAt: new Date("2026-03-01T00:16:00.000Z"),
    };
    const now = new Date("2026-03-01T00:00:00.000Z");
    expect(await connections.startSync(old, id, lease, now)).toEqual(expected);
    const synced = succeedSync(expected, now);
    expect(await connections.endSync(synced, "run")).toBe(true);
    expect(await connections.find(old, id)).toEqual(synced);
  });
});

describe("replacing a Connection's Credentials", () => {
  const now = new Date("2026-03-01T00:00:00.000Z");
  const paused = (added: Connection): Connection => ({
    ...added,
    status: { kind: "paused", reason: "credentialsRejected" },
  });
  const resumed = (added: Connection): Connection => ({
    ...added,
    status: { kind: "healthy" },
  });
  const addPaused = async (id: string) => {
    const added = paused(connection(id));
    await add(added, sealed(1));
    return added;
  };

  it("saves the new ones, the status and the request, together", async () => {
    const added = await addPaused("r-c1");
    const before = Math.floor(now.getTime() / 1000);
    expect(
      await connections.replaceCredentials(
        added,
        resumed(added),
        sealed(2),
        "r-r1" as RequestId,
        now,
      ),
    ).toBe("replaced");
    expect(await connections.find(user, added.id)).toEqual(resumed(added));
    expect(await item("CREDENTIALS#r-c1")).toMatchObject(sealed(2));
    expect(await item("REQUEST#r-r1")).toMatchObject({
      type: "Request",
      kind: "CredentialsReplaced",
      id: "r-c1",
      deleteAfter: before + 86_400,
    });
  });

  it("forgets the failure the User was told of", async () => {
    const added: Connection = {
      ...paused(connection("r-c9")),
      notifiedFailure: "credentialsRejected",
    };
    await add(added, sealed(1));
    expect(
      await connections.replaceCredentials(
        added,
        updateCredentials(added),
        sealed(2),
        "r-r9" as RequestId,
        now,
      ),
    ).toBe("replaced");
    expect(await connections.find(user, added.id)).toEqual({
      ...resumed(added),
      notifiedFailure: undefined,
    });
    expect(await item("CONNECTION#r-c9")).not.toHaveProperty("notifiedFailure");
  });

  it("saves nothing when the same request is sent again", async () => {
    const added = await addPaused("r-c2");
    const replace = (credentials: SealedCredentials) =>
      connections.replaceCredentials(
        added,
        resumed(added),
        credentials,
        "r-r2" as RequestId,
        now,
      );
    await replace(sealed(2));
    expect(await replace(sealed(3))).toBe("repeated");
    expect(await item("CREDENTIALS#r-c2")).toMatchObject(sealed(2));
  });

  it("saves nothing while a sync holds an unexpired lease", async () => {
    const added = await addPaused("r-c3");
    const lease = { token: "run", expiresAt: new Date(now.getTime() + 1) };
    await connections.startSync(user, added.id, lease, now);
    expect(
      await connections.replaceCredentials(
        added,
        resumed(added),
        sealed(2),
        "r-r3" as RequestId,
        now,
      ),
    ).toBe("busy");
    expect(await item("CREDENTIALS#r-c3")).toMatchObject(sealed(1));
    expect(await item("REQUEST#r-r3")).toBeUndefined();
    // Once the lease expires, a dead sync no longer blocks it.
    const later = new Date(now.getTime() + 1);
    expect(
      await connections.replaceCredentials(
        added,
        resumed(added),
        sealed(2),
        "r-r3" as RequestId,
        later,
      ),
    ).toBe("replaced");
  });

  it("saves nothing when a sync changed the status since it was read", async () => {
    const added = await addPaused("r-c4");
    await rawPut({
      ...connectionToItem(added),
      status: { kind: "failing", reason: "siteChanged" },
    });
    expect(
      await connections.replaceCredentials(
        added,
        resumed(added),
        sealed(2),
        "r-r4" as RequestId,
        now,
      ),
    ).toBe("busy");
    expect(await item("CREDENTIALS#r-c4")).toMatchObject(sealed(1));
  });

  it("saves nothing for a Connection that is gone", async () => {
    const gone = paused(connection("r-c5"));
    expect(
      await connections.replaceCredentials(
        gone,
        resumed(gone),
        sealed(2),
        "r-r5" as RequestId,
        now,
      ),
    ).toBe("gone");
    expect(await item("CREDENTIALS#r-c5")).toBeUndefined();
    expect(await item("REQUEST#r-r5")).toBeUndefined();
  });

  it("keeps a request ID to what it was first sent for", async () => {
    const added = await addPaused("r-c6");
    const replace = (requestId: string) =>
      connections.replaceCredentials(
        added,
        resumed(added),
        sealed(2),
        requestId as RequestId,
        now,
      );
    expect(await replace("r-r6")).toBe("replaced");
    expect(await connections.addedBy(user, "r-r6" as RequestId)).toBe(
      "requestTaken",
    );
    // The request that added the Connection.
    expect(await replace(`request-${added.id}`)).toBe("requestTaken");
  });
});

describe("a Connection's settings", () => {
  it("saves the name and sync time alone, keeping what a sync saved", async () => {
    const added = connection("s-c1");
    await add(added, sealed(1));
    await rawPut({
      ...connectionToItem(added),
      status: { kind: "failing", reason: "siteChanged" },
    });
    const syncTime = { kind: "chosen", at: { hour: 21, minute: 0 } } as const;
    expect(
      await connections.saveSettings({
        ...added,
        name: "生活費用",
        syncTime,
      }),
    ).toBe("saved");
    expect(await connections.find(user, added.id)).toEqual({
      ...added,
      name: "生活費用",
      syncTime,
      status: { kind: "failing", reason: "siteChanged" },
    });
  });

  it("saves nothing for a Connection that is gone", async () => {
    expect(await connections.saveSettings(connection("s-gone"))).toBe("gone");
    expect(await item("CONNECTION#s-gone")).toBeUndefined();
  });
});

describe("deleting a Connection", () => {
  const now = new Date("2026-03-01T00:00:00.000Z");
  const lease = (token: string, ms: number) => ({
    token,
    expiresAt: new Date(now.getTime() + ms),
  });

  it("marks it deleting: no sync starts, and nothing of it changes", async () => {
    const added = connection("d-c1");
    await connections.add(added, sealed(1), "d-r0" as RequestId);
    expect(await connections.startDeletion(user, added.id, now)).toBe(
      "started",
    );
    expect((await connections.find(user, added.id))?.status).toEqual({
      kind: "deleting",
      since: now,
    });
    expect(
      await connections.startSync(user, added.id, lease("run", 60_000), now),
    ).toBeUndefined();
    expect(await connections.saveSettings({ ...added, name: "x" })).toBe(
      "deleting",
    );
    // Even a request sent again, which would otherwise repair the schedule.
    expect(
      await connections.replaceCredentials(
        added,
        added,
        sealed(2),
        "d-r0" as RequestId,
        now,
      ),
    ).toBe("deleting");
    expect((await connections.find(user, added.id))?.name).toBe(added.name);
  });

  it("saves that the run gave up, and starts again from there", async () => {
    const added = connection("d-c5");
    await add(added, sealed(1));
    // Nothing failed for a Connection not deleting.
    await connections.failDeletion(user, added.id);
    expect((await connections.find(user, added.id))?.status).toEqual({
      kind: "healthy",
    });
    await connections.startDeletion(user, added.id, now);
    await connections.failDeletion(user, added.id);
    expect((await connections.find(user, added.id))?.status).toEqual({
      kind: "deletionFailed",
    });
    expect(await connections.startDeletion(user, added.id, now)).toBe(
      "started",
    );
    expect((await connections.find(user, added.id))?.status).toEqual({
      kind: "deleting",
      since: now,
    });
    await connections.failDeletion(user, "d-gone" as ConnectionId);
  });

  it("drops the lease of a sync that let it expire, so that sync saves nothing", async () => {
    const added = connection("d-c6");
    await add(added, sealed(1));
    const run = await connections.startSync(
      user,
      added.id,
      lease("run", 1),
      now,
    );
    if (!run || run === "busy") throw new Error("the sync did not start");
    const later = new Date(now.getTime() + 1);
    expect(await connections.startDeletion(user, added.id, later)).toBe(
      "started",
    );
    expect(await connections.endSync(run, "run")).toBe(false);
    expect((await connections.find(user, added.id))?.status).toEqual({
      kind: "deleting",
      since: later,
    });
  });

  it("waits for a sync that holds an unexpired lease", async () => {
    const added = connection("d-c2");
    await add(added, sealed(1));
    await connections.startSync(user, added.id, lease("run", 1), now);
    expect(await connections.startDeletion(user, added.id, now)).toBe("busy");
    const later = new Date(now.getTime() + 1);
    expect(await connections.startDeletion(user, added.id, later)).toBe(
      "started",
    );
  });

  it("finds no Connection that is gone", async () => {
    expect(
      await connections.startDeletion(user, "d-gone" as ConnectionId, now),
    ).toBe("gone");
  });

  it("deletes the Connection, its Credentials and the requests that name it, and no other", async () => {
    const added = connection("d-c3");
    const kept = connection("d-c4");
    await connections.add(added, sealed(1), "d-r1" as RequestId);
    await connections.add(kept, sealed(2), "d-r2" as RequestId);
    await connections.replaceCredentials(
      added,
      added,
      sealed(3),
      "d-r3" as RequestId,
      now,
    );
    await connections.delete(user, added.id);
    for (const sk of [
      "CONNECTION#d-c3",
      "CREDENTIALS#d-c3",
      "REQUEST#d-r1",
      "REQUEST#d-r3",
    ]) {
      expect(await item(sk)).toBeUndefined();
    }
    for (const sk of ["CONNECTION#d-c4", "CREDENTIALS#d-c4", "REQUEST#d-r2"]) {
      expect(await item(sk)).toBeDefined();
    }
    // Again, for a retry.
    await connections.delete(user, added.id);
  });
});
