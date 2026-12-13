import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAccounts } from "./accounts";
import { createMemoryConnections } from "./connections";
import { demoInstitution, type Seed } from "./seed";
import { update } from "./state";

const ID = "01M6A6FT000000000000000001";
const seed: Seed = {
  users: [
    {
      email: "taro@example.com",
      password: "pw",
      connections: [
        {
          id: ID,
          name: "カード",
          status: { kind: "healthy" },
          syncedMinutesAgo: 60,
          accounts: [
            { id: "01M6CRWH000000000000000001", kind: "card", name: "カード" },
          ],
        },
      ],
    },
  ],
  institutions: [demoInstitution],
};
const connections = createMemoryConnections(seed);
const accounts = createMemoryAccounts(seed);

const listed = async () => {
  const result = await connections.list();
  if (!result.ok) throw new Error("not listed");
  return result.value.find((c) => c.id === ID);
};

describe("the memory port's Connections", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    vi.useFakeTimers({ now: new Date("2026-12-10T06:30:00+09:00") });
    update(seed, (state) => {
      state.session = "taro@example.com";
    });
  });
  afterEach(() => vi.useRealTimers());

  it("moves the next sync to the time the User chose", async () => {
    await connections.changeSettings({
      connectionId: ID,
      name: "",
      syncTime: { hour: 21, minute: 0 },
    });
    expect((await listed())?.nextSyncAt).toEqual(
      new Date("2026-12-10T21:00:00+09:00"),
    );
  });

  it("lists a deleted Connection as deleting, refuses changes, then has it gone with its Accounts", async () => {
    expect(await connections.remove(ID)).toEqual({
      ok: true,
      value: undefined,
    });
    expect((await listed())?.status).toEqual({ kind: "deleting" });
    expect(
      await connections.changeSettings({
        connectionId: ID,
        name: "",
        syncTime: null,
      }),
    ).toEqual({ ok: false, error: "deleting" });
    expect(await connections.syncNow(ID)).toEqual({
      ok: false,
      error: "deleting",
    });

    vi.advanceTimersByTime(2_000);
    expect(await listed()).toBeUndefined();
    expect(await accounts.list()).toEqual({ ok: true, value: [] });
    expect(await connections.remove(ID)).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it("refuses a request ID sent for something else, as the Screen API does", async () => {
    const requestId = "5d0c8a4e-1f2b-4c3d-9e8f-7a6b5c4d3e2f";
    const credentials = { loginId: "taro", password: "p" };
    const added = await connections.add({
      requestId,
      institution: "demo",
      name: "",
      signInMethod: "loginId",
      credentials,
    });
    expect(added.ok).toBe(true);
    expect(
      await connections.updateCredentials({
        requestId,
        connectionId: ID,
        signInMethod: "loginId",
        credentials,
      }),
    ).toEqual({ ok: false, error: "invalidRequestId" });

    const update = "0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f";
    const updated = await connections.updateCredentials({
      requestId: update,
      connectionId: ID,
      signInMethod: "loginId",
      credentials,
    });
    expect(updated.ok).toBe(true);
    // Sent again, it does nothing more; sent to add, it is refused.
    expect(
      (
        await connections.updateCredentials({
          requestId: update,
          connectionId: ID,
          signInMethod: "loginId",
          credentials,
        })
      ).ok,
    ).toBe(true);
    expect(
      await connections.add({
        requestId: update,
        institution: "demo",
        name: "",
        signInMethod: "loginId",
        credentials,
      }),
    ).toEqual({ ok: false, error: "invalidRequestId" });
  });

  const addDemo = async (loginId: string) => {
    const added = await connections.add({
      requestId: "3b1f2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      institution: "demo",
      name: "",
      signInMethod: "loginId",
      credentials: { loginId, password: "p" },
    });
    if (!added.ok) throw new Error("not added");
    const id = added.value.id;
    vi.advanceTimersByTime(1_000);
    const result = await connections.list();
    const raised = result.ok ? result.value.find((c) => c.id === id) : null;
    if (raised?.status.kind !== "awaitingChallenge") {
      throw new Error("no Challenge raised");
    }
    return { id, challenge: raised.status.challenge };
  };
  const statusOf = async (id: string) => {
    const result = await connections.list();
    return result.ok ? result.value.find((c) => c.id === id)?.status : null;
  };

  it("raises a Challenge for a demo login ID, and goes on with the right answer to succeed", async () => {
    const { id, challenge } = await addDemo("otp-taro");
    expect(challenge).toMatchObject({
      kind: "oneTimePassword",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    expect((await connections.answerChallenge(id, " 123456 ")).ok).toBe(true);
    expect(await connections.skipChallenge(id)).toEqual({
      ok: false,
      error: "challengeAnswered",
    });

    vi.advanceTimersByTime(1_000);
    expect(await statusOf(id)).toEqual({ kind: "healthy" });
    vi.advanceTimersByTime(2_000);
    const result = await connections.list();
    const synced = result.ok ? result.value.find((c) => c.id === id) : null;
    expect(synced?.syncing).toBe(false);
    expect(synced?.lastSucceededAt).not.toBeNull();
  });

  it("ends the sync as challengeUnanswered on a wrong answer, a skip, or the Answer Window's end", async () => {
    const wrong = await addDemo("captcha-taro");
    expect(wrong.challenge).toMatchObject({ kind: "captcha" });
    // Letter case counts.
    await connections.answerChallenge(wrong.id, "mk7pq");
    vi.advanceTimersByTime(1_000);
    expect(await statusOf(wrong.id)).toEqual({
      kind: "failing",
      reason: "challengeUnanswered",
    });

    const sync = await connections.syncNow(wrong.id);
    expect(sync.ok).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect((await connections.skipChallenge(wrong.id)).ok).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(await statusOf(wrong.id)).toMatchObject({ kind: "failing" });

    await connections.syncNow(wrong.id);
    vi.advanceTimersByTime(1_000 + 10 * 60_000);
    expect(await connections.answerChallenge(wrong.id, "Mk7pQ")).toEqual({
      ok: false,
      error: "challengeExpired",
    });
    vi.advanceTimersByTime(5_000);
    expect(await statusOf(wrong.id)).toMatchObject({ kind: "failing" });
    expect(await connections.answerChallenge(wrong.id, "Mk7pQ")).toEqual({
      ok: false,
      error: "noChallenge",
    });
  });

  it("refuses an empty answer before anything else", async () => {
    expect(await connections.answerChallenge(ID, "  ")).toEqual({
      ok: false,
      error: "answerMissing",
    });
  });

  it("reports a sync's start and a raised Challenge to the watch", async () => {
    const events: string[] = [];
    const stop = connections.watch((event) => events.push(event));
    expect(events).toEqual(["live"]);
    await connections.syncNow(ID);
    vi.advanceTimersByTime(500);
    expect(events).toEqual(["live", "changed"]);
    vi.advanceTimersByTime(2_000);
    expect(events).toEqual(["live", "changed", "changed"]);
    stop();
  });
});
