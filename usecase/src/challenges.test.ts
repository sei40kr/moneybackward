import {
  type ChallengeId,
  type ChallengePrompt,
  type ConnectionId,
  newChallenge,
  newConnection,
  raiseChallenge,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { answerChallenge, approveChallenge, skipChallenge } from "./challenges";
import { MemoryChallengeAnswers, MemoryConnections } from "./memory";

const userId = "u1" as UserId;
const connectionId = "c1" as ConnectionId;
const owner = { userId, connectionId };
const raisedAt = new Date("2026-03-31T10:00:00.000Z");
/** What the sync would take as the answer, which leaves none behind. */
const taken = (deps: ReturnType<typeof setup>["deps"]) =>
  deps.answers.take(owner, "ch1" as ChallengeId);

function setup(
  waiting = true,
  prompt: ChallengePrompt = { kind: "oneTimePassword", hint: undefined },
) {
  const connections = new MemoryConnections();
  const created = newConnection(connectionId, userId, "demo", "給与口座");
  const challenge = newChallenge(
    "ch1" as ChallengeId,
    prompt,
    raisedAt,
    new Date("2026-03-31T11:00:00.000Z"),
  );
  connections.saved.set(`${userId}/${connectionId}`, {
    connection: waiting ? raiseChallenge(created, challenge) : created,
    credentials: {
      ciphertext: new Uint8Array(),
      iv: new Uint8Array(),
      tag: new Uint8Array(),
      encryptedDataKey: new Uint8Array(),
    },
  });
  let now = new Date("2026-03-31T10:05:00.000Z");
  const deps = {
    connections,
    answers: new MemoryChallengeAnswers(),
    now: () => now,
  };
  return {
    deps,
    setNow: (date: Date) => {
      now = date;
    },
  };
}

describe("answering a Challenge", () => {
  it("hands the answer, as typed less the spaces around it, to the waiting sync", async () => {
    const { deps } = setup();
    const result = await answerChallenge(deps, owner, " 123456 ");
    expect(result).toMatchObject({
      ok: true,
      value: { id: connectionId, status: { kind: "awaitingChallenge" } },
    });
    expect(await taken(deps)).toEqual({
      kind: "answered",
      text: "123456",
    });
  });

  it("refuses a second answer, and keeps the first", async () => {
    const { deps } = setup();
    await answerChallenge(deps, owner, "123456");
    expect(await answerChallenge(deps, owner, "654321")).toEqual({
      ok: false,
      error: "challengeAnswered",
    });
    expect(await skipChallenge(deps, owner)).toEqual({
      ok: false,
      error: "challengeAnswered",
    });
    expect(await taken(deps)).toEqual({
      kind: "answered",
      text: "123456",
    });
  });

  it("refuses an answer after the sync took the first", async () => {
    const { deps } = setup();
    await answerChallenge(deps, owner, "123456");
    await deps.answers.take(owner, "ch1" as ChallengeId);
    expect(await answerChallenge(deps, owner, "654321")).toEqual({
      ok: false,
      error: "challengeAnswered",
    });
  });

  it("refuses once the answer window ends", async () => {
    const { deps, setNow } = setup();
    setNow(new Date("2026-03-31T10:10:00.000Z"));
    expect(await answerChallenge(deps, owner, "123456")).toEqual({
      ok: false,
      error: "challengeExpired",
    });
    expect(await taken(deps)).toBeUndefined();
  });

  it("refuses when no sync waits on the Connection", async () => {
    const { deps } = setup(false);
    expect(await answerChallenge(deps, owner, "123456")).toEqual({
      ok: false,
      error: "noChallenge",
    });
  });

  it("refuses another User's Connection", async () => {
    const { deps } = setup();
    const other = { userId: "u2" as UserId, connectionId };
    expect(await answerChallenge(deps, other, "123456")).toEqual({
      ok: false,
      error: "connectionNotFound",
    });
    expect(await taken(deps)).toBeUndefined();
  });

  it("refuses a blank answer and stores nothing", async () => {
    const { deps } = setup();
    expect(await answerChallenge(deps, owner, "  ")).toEqual({
      ok: false,
      error: "answerMissing",
    });
    expect(await taken(deps)).toBeUndefined();
  });
});

describe("skipping a Challenge", () => {
  it("tells the waiting sync to stop", async () => {
    const { deps } = setup();
    expect((await skipChallenge(deps, owner)).ok).toBe(true);
    expect(await taken(deps)).toEqual({ kind: "skipped" });
  });

  it("refuses when no sync waits on the Connection", async () => {
    const { deps } = setup(false);
    expect(await skipChallenge(deps, owner)).toEqual({
      ok: false,
      error: "noChallenge",
    });
  });
});

describe("approving a Challenge", () => {
  const approval: ChallengePrompt = {
    kind: "approval",
    hint: undefined,
    qrCode: true,
  };

  it("tells the waiting sync the User approved it", async () => {
    const { deps } = setup(true, approval);
    expect(await approveChallenge(deps, owner)).toMatchObject({ ok: true });
    expect(await taken(deps)).toEqual({ kind: "approved" });
  });

  it("refuses text for an approval, and an approval for the other kinds", async () => {
    const wrongKind = { ok: false, error: "wrongKind" };
    const approvalWaits = setup(true, approval).deps;
    expect(await answerChallenge(approvalWaits, owner, "123456")).toEqual(
      wrongKind,
    );
    const otpWaits = setup().deps;
    expect(await approveChallenge(otpWaits, owner)).toEqual(wrongKind);
    expect(await taken(approvalWaits)).toBeUndefined();
    expect(await taken(otpWaits)).toBeUndefined();
  });

  it("can be skipped", async () => {
    const { deps } = setup(true, approval);
    expect(await skipChallenge(deps, owner)).toMatchObject({ ok: true });
    expect(await taken(deps)).toEqual({ kind: "skipped" });
  });
});
