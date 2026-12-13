import { describe, expect, it } from "vitest";
import {
  answerableChallenge,
  type CalendarDate,
  canSyncNow,
  changeSettings,
  type ChallengeId,
  type ConnectionId,
  type FailureReason,
  type Institution,
  type Challenge,
  type Connection,
  dailySyncTime,
  failSync,
  DELETION_STALLS_AFTER_MS,
  isDeleting,
  isExpired,
  isScheduled,
  newChallenge,
  newConnection,
  nextSyncAt,
  passChallenge,
  raiseChallenge,
  readFrom,
  startDeletion,
  statusAt,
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
const captcha = (now = raisedAt, stopBy = new Date("2026-12-10T07:00:00Z")) =>
  newChallenge(
    "ch1" as ChallengeId,
    { kind: "captcha", hint: "大文字と小文字を区別します。" },
    now,
    stopBy,
  );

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
    "challengeUnsupported",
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
    const waiting = raiseChallenge(paused, captcha());
    expect(waiting.status.kind).toBe("awaitingChallenge");
    expect(isScheduled(waiting)).toBe(true);
  });

  it("stays resumed when the sync that got past login fails after", () => {
    const waiting = raiseChallenge(paused, captcha());
    expect(failSync(waiting, "challengeUnanswered").status).toEqual({
      kind: "failing",
      reason: "challengeUnanswered",
    });
    expect(failSync(passChallenge(waiting), "siteChanged").status).toEqual({
      kind: "failing",
      reason: "siteChanged",
    });
  });
});

describe("updating credentials", () => {
  it("leaves a Connection that was not paused as it is", () => {
    const failing = failSync(healthy, "siteChanged");
    expect(updateCredentials(failing).status).toEqual(failing.status);
  });
});

describe("changing a Connection's settings", () => {
  const demo = { ...healthy, institution: "demo" as Institution };

  it("takes a name, trimmed, and a sync time, and keeps the rest", () => {
    const changed = changeSettings(demo, {
      name: " 生活費用 ",
      syncTime: { kind: "chosen", at: { hour: 21, minute: 30 } },
    });
    expect(changed).toEqual({
      ok: true,
      value: {
        ...demo,
        name: "生活費用",
        syncTime: { kind: "chosen", at: { hour: 21, minute: 30 } },
      },
    });
    if (!changed.ok) return;
    expect(dailySyncTime(changed.value)).toEqual({ hour: 21, minute: 30 });
  });

  it("names a Connection left blank after its Institution", () => {
    const changed = changeSettings(demo, {
      name: "",
      syncTime: { kind: "automatic" },
    });
    expect(changed.ok && changed.value.name).toBe("デモ銀行");
  });

  it.each([
    [{ hour: 24, minute: 0 }],
    [{ hour: -1, minute: 0 }],
    [{ hour: 6, minute: 60 }],
    [{ hour: 6.5, minute: 0 }],
  ])("refuses %o as a time of day", (at) => {
    expect(
      changeSettings(demo, { name: "x", syncTime: { kind: "chosen", at } }),
    ).toEqual({ ok: false, error: "invalidSyncTime" });
  });

  it("refuses a name over the limit", () => {
    expect(
      changeSettings(demo, {
        name: "あ".repeat(51),
        syncTime: { kind: "automatic" },
      }),
    ).toEqual({ ok: false, error: "nameTooLong" });
  });
});

describe("a Connection the User deleted", () => {
  const deleting = startDeletion(healthy, syncedAt);
  const failed: Connection = { ...healthy, status: { kind: "deletionFailed" } };

  it("is deleting until the run in the background ends, and so when that run gave up", () => {
    expect(deleting.status).toEqual({ kind: "deleting", since: syncedAt });
    expect(isDeleting(deleting)).toBe(true);
    expect(isDeleting(failed)).toBe(true);
    expect(isDeleting(healthy)).toBe(false);
  });

  it("shows a deletion as failed once it is deleting for longer than one can take", () => {
    const at = (ms: number) => new Date(syncedAt.getTime() + ms);
    expect(statusAt(deleting, at(DELETION_STALLS_AFTER_MS))).toEqual(
      deleting.status,
    );
    expect(statusAt(deleting, at(DELETION_STALLS_AFTER_MS + 1))).toEqual({
      kind: "deletionFailed",
    });
    expect(statusAt(healthy, at(DELETION_STALLS_AFTER_MS + 1))).toEqual(
      healthy.status,
    );
  });

  it.each([
    ["deleting", deleting],
    ["whose deletion failed", failed],
  ])("%s, takes no sync, no schedule and no settings", (_, connection) => {
    expect(isScheduled(connection)).toBe(false);
    expect(nextSyncAt(connection, syncedAt)).toBeUndefined();
    expect(canSyncNow(connection)).toEqual({ ok: false, error: "deleting" });
    expect(
      changeSettings(connection, {
        name: "x",
        syncTime: { kind: "automatic" },
      }),
    ).toEqual({ ok: false, error: "deleting" });
  });
});

describe("a Challenge", () => {
  const waiting = raiseChallenge(healthy, captcha());

  it("shows the Connection as awaiting the User", () => {
    expect(waiting.status).toEqual({
      kind: "awaitingChallenge",
      challenge: {
        id: "ch1",
        imageGeneration: 0,
        kind: "captcha",
        hint: "大文字と小文字を区別します。",
        expiresAt: new Date("2026-12-10T06:10:00Z"),
      },
    });
  });

  it("expires ten minutes after it is raised", () => {
    const challenge = challengeOf(waiting);
    expect(isExpired(challenge, new Date("2026-12-10T06:09:59Z"))).toBe(false);
    expect(isExpired(challenge, new Date("2026-12-10T06:10:00Z"))).toBe(true);
  });

  it("expires sooner when the sync must stop sooner", () => {
    const stopBy = new Date("2026-12-10T06:04:00Z");
    expect(captcha(raisedAt, stopBy).expiresAt).toEqual(stopBy);
  });

  it("leaves nothing for the User once answered, while the sync goes on", () => {
    expect(passChallenge(waiting).status).toEqual({ kind: "healthy" });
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
    ).toEqual({ ok: false, error: "challengeExpired" });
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

describe("a sync time", () => {
  const withId = (id: string) =>
    newConnection(id as ConnectionId, "u1" as UserId, institution, "");

  it("is automatic, from 06:00 to 06:59, for a new Connection", () => {
    expect(created.syncTime).toEqual({ kind: "automatic" });
    const { hour, minute } = dailySyncTime(created);
    expect(hour).toBe(6);
    expect(minute).toBeGreaterThanOrEqual(0);
    expect(minute).toBeLessThan(60);
  });

  it("stays the same for the same Connection", () => {
    expect(dailySyncTime(withId("c1"))).toEqual(dailySyncTime(created));
  });

  it("spreads Connections over every minute of the hour", () => {
    // UUIDs that differ only in their last digits, as sequential ones would.
    const minutes = Array.from({ length: 600 }, (_, i) => {
      const id = `0b7c2a1e-9d4f-4c3a-8e6b-${String(i).padStart(12, "0")}`;
      return dailySyncTime(withId(id)).minute;
    });
    const counts = new Array<number>(60).fill(0);
    for (const minute of minutes) counts[minute] = (counts[minute] ?? 0) + 1;
    // 10 a minute on average: every minute is used, and none crowds the others.
    expect(Math.min(...counts)).toBeGreaterThan(0);
    expect(Math.max(...counts)).toBeLessThan(25);
  });

  it("can be a time the User chose", () => {
    const chosen = {
      ...created,
      syncTime: { kind: "chosen", at: { hour: 21, minute: 30 } },
    } as const;
    expect(dailySyncTime(chosen)).toEqual({ hour: 21, minute: 30 });
  });
});

describe("the next sync", () => {
  // 06:10 on Japan time is 21:10 the day before in UTC.
  const at0610 = {
    ...created,
    syncTime: { kind: "chosen", at: { hour: 6, minute: 10 } },
  } as const;

  it.each([
    [
      "later the same day",
      "2026-12-10T05:00:00+09:00",
      "2026-12-10T06:10:00+09:00",
    ],
    [
      "the next day once it has passed",
      "2026-12-10T06:30:00+09:00",
      "2026-12-11T06:10:00+09:00",
    ],
    [
      "the next day at the very minute",
      "2026-12-10T06:10:00+09:00",
      "2026-12-11T06:10:00+09:00",
    ],
    [
      "after midnight on Japan time",
      "2026-12-10T23:30:00+09:00",
      "2026-12-11T06:10:00+09:00",
    ],
    [
      "after midnight in UTC",
      "2026-12-11T08:30:00+09:00",
      "2026-12-12T06:10:00+09:00",
    ],
    [
      "at the turn of the year",
      "2026-12-31T22:00:00+09:00",
      "2027-01-01T06:10:00+09:00",
    ],
    // Japan keeps no daylight saving: summer is 9 hours ahead of UTC too.
    ["in summer", "2026-07-01T07:00:00+09:00", "2026-07-02T06:10:00+09:00"],
  ])("comes %s", (_, now, next) => {
    expect(nextSyncAt(at0610, new Date(now))).toEqual(new Date(next));
  });

  it("comes at the automatic time", () => {
    const now = new Date("2026-12-10T00:00:00+09:00");
    const { minute } = dailySyncTime(created);
    expect(nextSyncAt(created, now)).toEqual(
      new Date(now.getTime() + (6 * 60 + minute) * 60_000),
    );
  });

  it("is none while the Connection is paused", () => {
    const paused = failSync(at0610, "consentRequired");
    expect(nextSyncAt(paused, new Date())).toBeUndefined();
  });

  it("still comes while a sync waits on a Challenge or failed", () => {
    const now = new Date("2026-12-10T05:00:00+09:00");
    const next = new Date("2026-12-10T06:10:00+09:00");
    expect(nextSyncAt(raiseChallenge(at0610, captcha(now)), now)).toEqual(next);
    expect(nextSyncAt(failSync(at0610, "siteChanged"), now)).toEqual(next);
  });
});

describe("a manual sync", () => {
  it.each([
    ["a healthy Connection", healthy],
    ["a failing one", failSync(healthy, "institutionUnavailable")],
    ["one paused for consent", failSync(healthy, "consentRequired")],
  ])("may start for %s", (_, connection) => {
    expect(canSyncNow(connection)).toEqual({ ok: true, value: connection });
  });

  it("may not start until rejected credentials are updated", () => {
    const rejected = failSync(healthy, "credentialsRejected");
    expect(canSyncNow(rejected)).toEqual({
      ok: false,
      error: "credentialsRejected",
    });
    const updated = updateCredentials(rejected);
    expect(canSyncNow(updated).ok).toBe(true);
  });
});

describe("where a sync reads from", () => {
  const day = (text: string) => text as CalendarDate;
  // 2026-12-13 in Japan, still 12-12 in UTC.
  const lastSynced = succeedSync(created, new Date("2026-12-12T16:00:00Z"));

  it("is as far back as the Institution keeps for the first sync", () => {
    expect(readFrom(created, undefined)).toBeUndefined();
    expect(readFrom(created, day("2026-01-01"))).toBeUndefined();
  });

  it("is 31 days before the day in Japan the last sync succeeded", () => {
    expect(readFrom(lastSynced, undefined)).toBe("2026-11-12");
  });

  it("goes back to the oldest Pending Transaction when it is older", () => {
    expect(readFrom(lastSynced, day("2026-09-30"))).toBe("2026-09-30");
  });

  it("ignores a Pending Transaction within the 31 days", () => {
    expect(readFrom(lastSynced, day("2026-12-01"))).toBe("2026-11-12");
  });
});
