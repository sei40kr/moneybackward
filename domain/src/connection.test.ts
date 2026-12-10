import { describe, expect, it } from "vitest";
import {
  answerableChallenge,
  type ChallengeImageId,
  type ConnectionId,
  type FailureReason,
  type Institution,
  type Challenge,
  type Connection,
  failSync,
  isExpired,
  isScheduled,
  newConnection,
  raiseChallenge,
  succeedSync,
  type SyncFailure,
  updateCredentials,
  type UserId,
} from "./index";

// The rules do not depend on which Institution it is.
const institution = "testBank" as Institution;

const created = newConnection(
  "c1" as ConnectionId,
  "u1" as UserId,
  institution,
  "個人用カード",
);
const syncedAt = new Date("2026-12-09T06:00:00Z");
const healthy = succeedSync(created, syncedAt);
const raisedAt = new Date("2026-12-10T06:00:00Z");
const captchaPrompt = {
  kind: "captcha",
  image: "img1" as ChallengeImageId,
} as const;

const challengeOf = (connection: Connection): Challenge => {
  if (connection.status.kind !== "awaitingChallenge") {
    throw new Error(`not awaiting a Challenge: ${connection.status.kind}`);
  }
  return connection.status.challenge;
};

describe("a new Connection", () => {
  it("is healthy and scheduled before any sync ends", () => {
    expect(created.status).toEqual({ kind: "healthy" });
    expect(created.lastSucceededAt).toBeUndefined();
    expect(isScheduled(created)).toBe(true);
  });
});

describe("a failed sync", () => {
  it.each<SyncFailure>(["credentialsRejected", "consentRequired"])(
    "pauses the Connection when only the User can fix it (%s)",
    (failure) => {
      const after = failSync(healthy, failure);
      expect(after.status).toEqual({ kind: "paused", reason: failure });
      expect(isScheduled(after)).toBe(false);
    },
  );

  it.each<SyncFailure>([
    "siteChanged",
    "institutionUnavailable",
    "challengeUnanswered",
  ])(
    "keeps the schedule when the next sync may get past it (%s)",
    (failure) => {
      const after = failSync(healthy, failure);
      expect(after.status).toEqual({ kind: "failing", reason: failure });
      expect(after.lastSucceededAt).toEqual(syncedAt);
      expect(isScheduled(after)).toBe(true);
    },
  );
});

describe("a paused Connection", () => {
  const paused = failSync(healthy, "credentialsRejected");

  it("resumes when a manual sync succeeds", () => {
    const at = new Date("2026-12-10T06:14:00Z");
    const after = succeedSync(paused, at);
    expect(after.status).toEqual({ kind: "healthy" });
    expect(after.lastSucceededAt).toEqual(at);
    expect(isScheduled(after)).toBe(true);
  });

  it("resumes when the credentials are updated", () => {
    const after = updateCredentials(paused);
    expect(after.status).toEqual({ kind: "healthy" });
    expect(isScheduled(after)).toBe(true);
  });

  it.each<FailureReason>([
    "siteChanged",
    "institutionUnavailable",
    "challengeUnanswered",
  ])(
    "stays paused when a manual sync fails for another reason (%s)",
    (failure) => {
      const after = failSync(paused, failure);
      expect(after.status).toEqual({
        kind: "paused",
        reason: "credentialsRejected",
      });
      expect(isScheduled(after)).toBe(false);
    },
  );

  it("resumes when a manual sync gets past login to a Challenge", () => {
    const waiting = raiseChallenge(paused, captchaPrompt, raisedAt);
    expect(waiting.status.kind).toBe("awaitingChallenge");
    expect(isScheduled(waiting)).toBe(true);
  });
});

describe("updating credentials", () => {
  it("leaves a Connection that was not paused as it is", () => {
    const failing = failSync(healthy, "siteChanged");
    expect(updateCredentials(failing).status).toEqual(failing.status);
  });
});

describe("a Challenge", () => {
  const waiting = raiseChallenge(healthy, captchaPrompt, raisedAt);

  it("shows the Connection as awaiting the User", () => {
    expect(waiting.status).toEqual({
      kind: "awaitingChallenge",
      challenge: {
        prompt: captchaPrompt,
        expiresAt: new Date("2026-12-10T06:10:00Z"),
      },
    });
  });

  it("expires ten minutes after it is raised", () => {
    const challenge = challengeOf(waiting);
    expect(isExpired(challenge, new Date("2026-12-10T06:09:59Z"))).toBe(false);
    expect(isExpired(challenge, new Date("2026-12-10T06:10:00Z"))).toBe(true);
  });

  it("can be answered before it expires", () => {
    const at = new Date("2026-12-10T06:09:59Z");
    expect(answerableChallenge(waiting, at)).toEqual({
      ok: true,
      value: challengeOf(waiting),
    });
  });

  it("cannot be answered once it expires", () => {
    expect(
      answerableChallenge(waiting, new Date("2026-12-10T06:10:00Z")),
    ).toEqual({ ok: false, error: "expired" });
  });

  it("cannot be answered when no sync is waiting", () => {
    expect(answerableChallenge(healthy, raisedAt)).toEqual({
      ok: false,
      error: "noChallenge",
    });
  });

  it("is gone once the sync ends", () => {
    const ended = failSync(waiting, "challengeUnanswered");
    expect(ended.status).toEqual({
      kind: "failing",
      reason: "challengeUnanswered",
    });
  });
});
