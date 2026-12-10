import { describe, expect, it } from "vitest";
import {
  type AccountId,
  calendarDate,
  dateRange,
  type Result,
  recordLines,
  type Transaction,
  type TransactionContents,
  type TransactionId,
  type TransactionLine,
  type TransactionStatus,
  yen,
} from "./index";

const must = <T>(result: Result<T, unknown>): T => {
  if (!result.ok) throw new Error(`unexpected ${String(result.error)}`);
  return result.value;
};
const day = (text: string) => must(calendarDate(text));

const contents = (
  overrides: { amount?: number; description?: string; usedOn?: string } = {},
): TransactionContents => ({
  usedOn: day(overrides.usedOn ?? "2026-12-06"),
  description: overrides.description ?? "ｱﾏｿﾞﾝ",
  amount: must(yen(overrides.amount ?? -3480)),
});
const pending: TransactionStatus = { kind: "pending" };
const posted = (postedOn?: string): TransactionStatus => ({
  kind: "posted",
  postedOn: postedOn === undefined ? undefined : day(postedOn),
});
const line = (
  status: TransactionStatus = pending,
  overrides: Parameters<typeof contents>[0] = {},
): TransactionLine => ({ ...contents(overrides), status });

const accountId = "a1" as AccountId;
const december = must(dateRange(day("2026-12-01"), day("2026-12-31")));
const readAt = new Date("2026-12-07T06:04:00Z");
const laterAt = new Date("2026-12-10T06:05:00Z");

/** Records `lines` the way a sync would, numbering new Transactions t1, t2, ... */
const sync = (
  lines: TransactionLine[],
  options: {
    existing?: Transaction[];
    now?: Date;
    period?: typeof december;
  } = {},
) => {
  let next = (options.existing?.length ?? 0) + 1;
  return recordLines({
    accountId,
    existing: options.existing ?? [],
    period: options.period ?? december,
    lines,
    newId: () => `t${next++}` as TransactionId,
    now: options.now ?? readAt,
  });
};

describe("a line read for the first time", () => {
  it("becomes a new Transaction with its status and one Revision", () => {
    expect(sync([line()])).toEqual([
      {
        id: "t1",
        accountId,
        status: pending,
        revisions: [{ ...contents(), recordedAt: readAt }],
      },
    ]);
  });
});

describe("a Transaction the institution posts", () => {
  const existing = sync([line()]);

  it("takes the new status without a Revision when its contents stay", () => {
    expect(
      sync([line(posted("2026-12-10"))], { existing, now: laterAt }),
    ).toEqual([{ ...existing[0], status: posted("2026-12-10") }]);
  });

  it("gains a Revision, newest first, when its contents change too", () => {
    const renamed = contents({ description: "AMAZON.CO.JP" });
    expect(
      sync([{ ...renamed, status: posted("2026-12-10") }], {
        existing,
        now: laterAt,
      }),
    ).toEqual([
      {
        id: "t1",
        accountId,
        status: posted("2026-12-10"),
        revisions: [
          { ...renamed, recordedAt: laterAt },
          { ...contents(), recordedAt: readAt },
        ],
      },
    ]);
  });

  it("is not recorded again when nothing changed", () => {
    expect(sync([line()], { existing, now: laterAt })).toEqual([]);
  });
});

describe("Presumed Matches", () => {
  it("keep same-fare rides of one day paired as rides are added", () => {
    const ride = (description: string) =>
      line(pending, { amount: -178, description });
    const existing = sync([ride("新宿→渋谷"), ride("渋谷→新宿")]);

    const recorded = sync(
      [ride("新宿→渋谷"), ride("渋谷→新宿"), ride("新宿→池袋")],
      { existing, now: laterAt },
    );

    expect(recorded.map(({ id, revisions }) => [id, revisions])).toEqual([
      [
        "t3",
        [
          {
            ...contents({ amount: -178, description: "新宿→池袋" }),
            recordedAt: laterAt,
          },
        ],
      ],
    ]);
  });
});

describe("a pending Transaction no longer listed", () => {
  it("is cancelled when a hold settles for another amount, which becomes a new Transaction", () => {
    const existing = sync([line(pending, { amount: -10000 })]);

    const recorded = sync([line(posted(), { amount: -6212 })], {
      existing,
      now: laterAt,
    });

    expect(recorded.map(({ id, status }) => [id, status.kind])).toEqual([
      ["t2", "posted"],
      ["t1", "cancelled"],
    ]);
  });

  it("is left alone when its usage date is outside the period read", () => {
    const existing = sync([line(pending, { usedOn: "2026-11-30" })], {
      period: must(dateRange(day("2026-11-01"), day("2026-11-30"))),
    });
    expect(sync([], { existing, now: laterAt })).toEqual([]);
  });
});

describe("a posted Transaction no longer listed", () => {
  it("is left as it is", () => {
    const existing = sync([line(posted())]);
    expect(sync([], { existing, now: laterAt })).toEqual([]);
  });
});

describe("recording lines", () => {
  it("refuses Transactions of another Account", () => {
    const [other] = sync([line()]) as [Transaction];
    expect(() =>
      sync([], { existing: [{ ...other, accountId: "a2" as AccountId }] }),
    ).toThrow();
  });

  it("refuses a line outside the period read", () => {
    expect(() => sync([line(pending, { usedOn: "2026-11-30" })])).toThrow();
  });
});

describe("a date range", () => {
  it("cannot end before it starts", () => {
    expect(dateRange(day("2026-12-31"), day("2026-12-01"))).toEqual({
      ok: false,
      error: "endsBeforeStart",
    });
  });
});

describe("the shape of a status", () => {
  it("cannot give a pending Transaction a posting date", () => {
    const status: TransactionStatus = {
      kind: "pending",
      // @ts-expect-error Only a posted Transaction has a posting date.
      postedOn: day("2026-12-06"),
    };
    expect(status).toBeDefined();
  });
});
