import { describe, expect, it } from "vitest";
import { PAUSE_REASONS } from "@moneybackward/domain";
import {
  accountCount,
  adviceFor,
  accountNames,
  ago,
  byAttention,
  countdown,
  describeStatus,
  minutesLeft,
  openChallenge,
  nextSync,
  REQUEST_SHOWN_WITHIN_MS,
  shown,
  syncAction,
  syncRefusal,
  until,
  windowLeft,
} from "./connections";
import type { Account, Challenge, Connection, ConnectionStatus } from "./ports";

const otp = (expiresAt: Date): Challenge => ({
  id: "challenge",
  kind: "oneTimePassword",
  hint: null,
  expiresAt,
});

const awaiting = (expiresAt = new Date()): ConnectionStatus => ({
  kind: "awaitingChallenge",
  challenge: otp(expiresAt),
});

const connection = (name: string, status: ConnectionStatus): Connection => ({
  id: name,
  institution: "demo",
  name,
  status,
  lastSucceededAt: null,
  nextSyncAt: null,
  syncing: false,
  syncTime: null,
});

describe("ago", () => {
  const now = new Date("2026-12-10T07:00:00+09:00");
  const agoBy = (minutes: number) =>
    ago(new Date(now.getTime() - minutes * 60_000), now);

  it("counts whole minutes, then hours, then days", () => {
    expect(agoBy(0.5)).toBe("たった今");
    expect(agoBy(55)).toBe("55分前");
    expect(agoBy(59.9)).toBe("59分前");
    expect(agoBy(62)).toBe("1時間前");
    expect(agoBy(23 * 60 + 59)).toBe("23時間前");
    expect(agoBy(24 * 60 + 48)).toBe("1日前");
    expect(agoBy(3 * 24 * 60 + 30)).toBe("3日前");
  });

  it("calls a time just ahead of this device's clock たった今", () => {
    expect(agoBy(-5)).toBe("たった今");
  });
});

describe("describeStatus", () => {
  it("names a pause by its reason", () => {
    expect(
      describeStatus({ kind: "paused", reason: "credentialsRejected" }, false),
    ).toEqual({
      label: "認証エラー",
      tone: "red",
      reason: "パスワード更新まで停止中",
    });
    expect(
      describeStatus({ kind: "paused", reason: "consentRequired" }, false)
        .label,
    ).toBe("要対応");
  });

  it("calls a failure on this service's side 取得失敗 too", () => {
    expect(
      describeStatus({ kind: "failing", reason: "internalError" }, false),
    ).toEqual({
      label: "取得失敗",
      tone: "red",
      reason: "このサービス側のエラーか時間切れ",
    });
  });

  it("calls a deleted Connection 削除中, and 削除に失敗 once that gave up", () => {
    expect(describeStatus({ kind: "deleting" }, false)).toEqual({
      label: "削除中",
      tone: "gray",
      reason: null,
    });
    expect(describeStatus({ kind: "deletionFailed" }, false)).toMatchObject({
      label: "削除に失敗",
      tone: "red",
    });
  });

  it("calls a Connection 取得中 while a sync runs, over how the last one ended", () => {
    const syncing = {
      label: "取得中",
      tone: "blue",
      reason: null,
      syncing: true,
    };
    expect(describeStatus({ kind: "healthy" }, true)).toEqual(syncing);
    expect(
      describeStatus({ kind: "failing", reason: "siteChanged" }, true),
    ).toEqual(syncing);
    expect(
      describeStatus({ kind: "paused", reason: "consentRequired" }, true),
    ).toEqual(syncing);
  });

  it("keeps 削除中 while a sync runs, since a deletion outranks it", () => {
    expect(describeStatus({ kind: "deleting" }, true).label).toBe("削除中");
  });
});

describe("byAttention", () => {
  it("puts a waiting Challenge first, then paused, then failing, and one being deleted last, keeping the order within each", () => {
    const sorted = byAttention([
      connection("f", { kind: "deleting" }),
      connection("a", { kind: "healthy" }),
      connection("b", { kind: "failing", reason: "siteChanged" }),
      connection("c", { kind: "healthy" }),
      connection("d", { kind: "paused", reason: "consentRequired" }),
      connection("e", awaiting()),
    ]);
    expect(sorted.map((c) => c.name)).toEqual(["e", "d", "b", "a", "c", "f"]);
  });
});

describe("until", () => {
  const now = new Date("2026-12-10T07:00:00+09:00");
  const untilBy = (minutes: number) =>
    until(new Date(now.getTime() + minutes * 60_000), now);

  it("counts whole minutes, then hours, then days", () => {
    expect(untilBy(23 * 60 + 40)).toBe("23時間後");
    expect(untilBy(59.9)).toBe("59分後");
    expect(untilBy(60)).toBe("1時間後");
    expect(untilBy(2 * 24 * 60)).toBe("2日後");
  });

  it("calls a time now or past まもなく", () => {
    expect(untilBy(0.5)).toBe("まもなく");
    expect(untilBy(-3)).toBe("まもなく");
  });
});

describe("nextSync", () => {
  const now = new Date("2026-12-10T07:00:00+09:00");
  const healthy = {
    ...connection("a", { kind: "healthy" }),
    nextSyncAt: new Date("2026-12-11T06:40:00+09:00"),
  };

  it("says when the schedule next syncs, or 停止中 while paused", () => {
    expect(nextSync(healthy, false, now)).toEqual({
      label: "23時間後",
      at: healthy.nextSyncAt,
    });
    expect(
      nextSync(
        connection("b", { kind: "paused", reason: "consentRequired" }),
        false,
        now,
      ),
    ).toEqual({ label: "停止中", at: null });
  });

  it("shows a dash while a sync runs", () => {
    expect(nextSync(healthy, true, now)).toEqual({ label: "—", at: null });
  });
});

describe("syncAction", () => {
  it("offers 今すぐ取得 when healthy and 再取得 after a failure the sync itself can get past", () => {
    expect(syncAction({ kind: "healthy" })).toBe("今すぐ取得");
    expect(syncAction({ kind: "failing", reason: "siteChanged" })).toBe(
      "再取得",
    );
    expect(syncAction({ kind: "paused", reason: "consentRequired" })).toBe(
      "再取得",
    );
  });

  it("offers nothing while a Challenge waits, until the Credentials are updated, or once deleted", () => {
    expect(syncAction(awaiting())).toBeNull();
    expect(syncAction({ kind: "deleting" })).toBeNull();
    expect(syncAction({ kind: "deletionFailed" })).toBeNull();
    expect(
      syncAction({ kind: "paused", reason: "credentialsRejected" }),
    ).toBeNull();
  });
});

describe("adviceFor", () => {
  it("says scheduled syncs stopped exactly for the failures that pause a Connection", () => {
    const reasons = [
      "credentialsRejected",
      "consentRequired",
      "siteChanged",
      "institutionUnavailable",
      "challengeUnanswered",
      "challengeUnsupported",
      "internalError",
    ] as const;
    const paused = reasons.filter((r) => adviceFor(r, "デモ銀行").paused);
    expect(paused).toEqual([...PAUSE_REASONS]);
  });

  it("names the Institution where the User must act", () => {
    expect(adviceFor("consentRequired", "デモ銀行").steps[0]).toBe(
      "デモ銀行のサイトにログインする",
    );
  });
});

describe("accountNames and accountCount", () => {
  const account = (name: string, kind: Account["kind"] = "bank"): Account => ({
    id: name,
    connectionId: "c",
    kind,
    name,
  });

  it("names two Accounts and counts the rest", () => {
    expect(accountNames([account("普通預金"), account("定期預金")])).toBe(
      "普通預金、定期預金",
    );
    expect(
      accountNames([
        account("代表口座"),
        account("ハイブリッド"),
        account("外貨"),
      ]),
    ).toBe("代表口座、ハイブリッド ほか1");
    expect(accountNames([])).toBeNull();
  });

  it("counts cards in 枚 and anything else in 口座", () => {
    expect(accountCount([account("A", "card"), account("B", "card")])).toBe(
      "2枚",
    );
    expect(accountCount([account("A"), account("B", "card")])).toBe("2口座");
    expect(accountCount([])).toBeNull();
  });
});

describe("shown", () => {
  const before = {
    ...connection("a", { kind: "failing", reason: "siteChanged" }),
    lastSucceededAt: new Date("2026-12-08T06:40:00+09:00"),
  };
  // syncNow answered at 0, while read 3 was under way.
  const requested = { at: 0, before, answeredAfterRead: 3 };
  const sending = { ...requested, answeredAfterRead: Number.POSITIVE_INFINITY };

  it("waits while a later read lists the Connection as syncNow answered it", () => {
    expect(shown(requested, before, 4, 5_000)).toBe(false);
  });

  it("ends once the sync runs, or ended with a change, or the wait runs out", () => {
    expect(shown(requested, { ...before, syncing: true }, 4, 1)).toBe(true);
    expect(
      shown(requested, { ...before, lastSucceededAt: new Date() }, 4, 1),
    ).toBe(true);
    expect(
      shown(
        requested,
        { ...before, status: { kind: "failing", reason: "internalError" } },
        4,
        1,
      ),
    ).toBe(true);
    expect(shown(requested, before, 4, REQUEST_SHOWN_WITHIN_MS + 1)).toBe(true);
    expect(shown(requested, undefined, 4, 1)).toBe(true);
  });

  it("takes a running sync from a read begun before syncNow answered", () => {
    expect(shown(sending, { ...before, syncing: true }, 3, 1)).toBe(true);
    expect(shown(requested, { ...before, syncing: true }, 3, 1)).toBe(true);
  });

  it("takes nothing else from a read begun before syncNow answered", () => {
    const changed = { ...before, lastSucceededAt: new Date() };
    expect(shown(sending, changed, 3, REQUEST_SHOWN_WITHIN_MS + 1)).toBe(false);
    expect(shown(requested, changed, 3, REQUEST_SHOWN_WITHIN_MS + 1)).toBe(
      false,
    );
  });
});

describe("syncRefusal", () => {
  it("says why each refusal started nothing, naming the Connection", () => {
    expect(syncRefusal("旅行用", "syncing")).toBe(
      "旅行用は取得中です。終わると一覧に反映します。",
    );
    expect(syncRefusal("事業用", "credentialsRejected")).toBe(
      "事業用はパスワード更新まで取得できません。",
    );
    expect(syncRefusal("貯蓄用", "connectionNotFound")).toBe(
      "貯蓄用が見つかりませんでした。一覧を読み込み直しました。",
    );
    expect(syncRefusal("デモ銀行", "failed")).toBe(
      "デモ銀行の取得を始められませんでした。時間をおいて、もう一度お試しください。",
    );
  });
});

describe("a Challenge's time left", () => {
  const now = new Date("2026-12-10T07:00:00+09:00");
  const left = (ms: number) => otp(new Date(now.getTime() + ms));

  it("counts down in minutes and seconds, and in whole minutes, both rounded up", () => {
    const challenge = left(7 * 60_000 + 41_100);
    expect(countdown(challenge, now)).toBe("7:42");
    expect(minutesLeft(challenge, now)).toBe(8);
    expect(countdown(left(9_000), now)).toBe("0:09");
    expect(countdown(left(1), now)).toBe("0:01");
  });

  it("measures against a full Answer Window of 10 minutes", () => {
    expect(windowLeft(left(7 * 60_000 + 42_000), now)).toBeCloseTo(0.77);
    expect(windowLeft(left(-1), now)).toBe(0);
  });

  it("stops at nothing once the Answer Window ends, and the Challenge is no longer open", () => {
    const expired = left(-30_000);
    expect(countdown(expired, now)).toBe("0:00");
    expect(minutesLeft(expired, now)).toBe(0);
    expect(
      openChallenge(connection("a", awaiting(expired.expiresAt)), now),
    ).toBeNull();
    expect(
      openChallenge(connection("a", awaiting(left(1).expiresAt)), now)?.id,
    ).toBe("challenge");
  });

  it("names the badge by the Challenge's kind", () => {
    expect(describeStatus(awaiting(), false).label).toBe("OTP待ち");
    expect(
      describeStatus(
        {
          kind: "awaitingChallenge",
          challenge: { ...otp(now), kind: "captcha", imageUrl: "x" },
        },
        false,
      ).label,
    ).toBe("画像認証待ち");
  });

  it("shows the Challenge rather than 取得中, as it is the more urgent", () => {
    expect(describeStatus(awaiting(), true).label).toBe("OTP待ち");
  });
});
