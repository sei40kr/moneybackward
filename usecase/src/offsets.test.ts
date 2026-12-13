import {
  type AccountId,
  type BillingMonth,
  type CalendarDate,
  type ChallengeId,
  type ConnectionId,
  type Credentials,
  newConnection,
  ok,
  type StatementLine,
  type TransactionId,
  type TransactionLine,
  type UserId,
  type Yen,
} from "@moneybackward/domain";
import { describe, expect, it, vi } from "vitest";
import { deleteConnection, finishDeletion } from "./delete-connection";
import {
  MemoryChallengeAnswers,
  MemoryChallengeImages,
  MemoryConnectionChanges,
  MemoryConnections,
  MemoryCredentialsOpener,
  MemoryRememberedDevices,
  MemoryDeletionStarter,
  MemorySyncSchedules,
  memoryKeyMacs,
  memoryRecords,
} from "./memory";
import type { ScrapedAccount } from "./scraper";
import { syncConnection } from "./sync";

const userId = "u1" as UserId;
const day = (text: string) => text as CalendarDate;
const march = { from: day("2026-03-01"), to: day("2026-03-31") };

const debit = (
  usedOn: string,
  amount: number,
  status: TransactionLine["status"] = { kind: "posted", postedOn: undefined },
): TransactionLine => ({
  usedOn: day(usedOn),
  amount: amount as Yen,
  description: "ｶｰﾄﾞ",
  status,
});
const bankAccount = (
  key: string,
  lines: TransactionLine[],
): ScrapedAccount => ({
  key,
  kind: "bank",
  name: "普通預金",
  balance: 100_000 as Yen,
  period: march,
  lines,
});
const statement = (
  month: string,
  amount: number,
  debitOn: string,
): StatementLine => ({
  month: month as BillingMonth,
  amount: amount as Yen,
  debitOn: day(debitOn),
});
const cardAccount = (key: string, lines: StatementLine[]): ScrapedAccount => ({
  key,
  kind: "card",
  name: key,
  balance: -10_000 as Yen,
  period: march,
  lines: [],
  statements: {
    period: { from: day("2026-01-01"), to: day("2026-04-30") },
    lines,
  },
});

/** A User with Connections of their own; each sync reports what `reports` holds for it then. */
function setup(connectionIds: string[]) {
  const reports: Record<string, ScrapedAccount[]> = {};
  const now = new Date("2026-03-31T10:00:00.000Z");
  const clock = () => now;
  const connections = new MemoryConnections();
  const credentials = new MemoryCredentialsOpener();
  for (const id of connectionIds) {
    connections.saved.set(`${userId}/${id}`, {
      connection: newConnection(id as ConnectionId, userId, "demo", id),
      credentials: {
        ciphertext: new Uint8Array(),
        iv: new Uint8Array(),
        tag: new Uint8Array(),
        encryptedDataKey: new Uint8Array(),
      },
    });
    credentials.stored.set(`${userId}/${id}`, {
      signInMethod: "loginId",
      values: { loginId: id, password: "pw" },
    } as unknown as Credentials);
  }
  let ids = 0;
  let runs = 0;
  const deps = {
    connections,
    credentials,
    devices: new MemoryRememberedDevices(),
    scraperFor: () => ({
      scrape: async (given: Credentials) =>
        ok(reports[given.values.loginId ?? ""] ?? []),
    }),
    ...memoryRecords(),
    keyMacs: memoryKeyMacs,
    balances: { record: async () => {} },
    newAccountId: () => `a${ids++}` as AccountId,
    newTransactionId: () =>
      `t${String(ids++).padStart(3, "0")}` as TransactionId,
    answers: new MemoryChallengeAnswers(),
    images: new MemoryChallengeImages(),
    changes: new MemoryConnectionChanges(),
    schedules: new MemorySyncSchedules(),
    deletions: new MemoryDeletionStarter(),
    newChallengeId: () => "ch" as ChallengeId,
    now: clock,
    pause: async () => {},
    notifiers: [],
  };
  return {
    deps,
    reports,
    sync: async (connectionId: string) => {
      const synced = await syncConnection(
        deps,
        { userId, connectionId: connectionId as ConnectionId },
        {
          id: `run-${runs++}`,
          deadline: new Date(now.getTime() + 60_000),
          trigger: "manual",
        },
      );
      expect(synced).toMatchObject({ status: { kind: "healthy" } });
    },
    remove: async (connectionId: string) => {
      const owner = { userId, connectionId: connectionId as ConnectionId };
      await deleteConnection(deps, owner);
      await finishDeletion(deps, owner);
    },
    /** Each Transaction's Offset, as the card Account's key and month, by usage date and amount. */
    offsets: async () => {
      const accounts = await deps.accounts.list(userId);
      const keyOf = (id: AccountId) =>
        accounts.find((a) => a.id === id)?.institutionKeyMac.slice(4);
      return Object.fromEntries(
        [...deps.transactions.saved.values()].map((t) => [
          `${t.revisions[0].usedOn} ${t.revisions[0].amount} ${t.id}`,
          t.offset && `${keyOf(t.offset.cardAccountId)} ${t.offset.month}`,
        ]),
      );
    },
  };
}

describe("matching Offsets after each sync", () => {
  it.each([
    ["the bank", ["bank", "card"]],
    ["the card", ["card", "bank"]],
  ])("matches the same whichever side syncs first: %s", async (_, order) => {
    const { reports, sync, offsets } = setup(["bank", "card"]);
    reports.bank = [
      bankAccount("b1", [
        debit("2026-03-27", -48_210),
        debit("2026-03-05", -900),
      ]),
    ];
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    for (const id of order) await sync(id);
    expect(Object.values(await offsets())).toEqual(["visa 2026-02", undefined]);
  });

  it("leaves both sides of every ambiguous case unmatched", async () => {
    const { reports, sync, offsets } = setup(["bank", "card"]);
    reports.bank = [
      bankAccount("b1", [
        // Two debits for one Statement.
        debit("2026-03-10", -12_000),
        debit("2026-03-12", -12_000),
        // One debit for two Statements.
        debit("2026-03-27", -7_700),
      ]),
    ];
    reports.card = [
      cardAccount("visa", [statement("2026-02", 12_000, "2026-03-10")]),
      cardAccount("gold", [statement("2026-02", 7_700, "2026-03-26")]),
      cardAccount("plat", [statement("2026-02", 7_700, "2026-03-27")]),
    ];
    await sync("card");
    await sync("bank");
    expect(Object.values(await offsets())).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("removes the Offset of a debit cancelled later, and of a Statement the issuer withdrew", async () => {
    const { reports, sync, offsets } = setup(["bank", "card"]);
    reports.bank = [
      bankAccount("b1", [
        debit("2026-03-27", -48_210, { kind: "pending" }),
        debit("2026-03-10", -5_000),
      ]),
    ];
    reports.card = [
      cardAccount("visa", [
        statement("2026-02", 48_210, "2026-03-27"),
        statement("2026-01", 5_000, "2026-03-10"),
      ]),
    ];
    await sync("bank");
    await sync("card");
    expect(Object.values(await offsets())).toEqual([
      "visa 2026-02",
      "visa 2026-01",
    ]);

    reports.bank = [bankAccount("b1", [debit("2026-03-10", -5_000)])];
    await sync("bank");
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    await sync("card");
    expect(Object.values(await offsets())).toEqual([undefined, undefined]);
  });
});

describe("matching Offsets when a Connection is deleted", () => {
  it("removes the Offsets of a deleted card", async () => {
    const { reports, sync, remove, offsets } = setup(["bank", "card"]);
    reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    await sync("bank");
    await sync("card");
    await remove("card");
    expect(Object.values(await offsets())).toEqual([undefined]);
  });

  it("matches a debit left ambiguous only by a deleted bank's debit", async () => {
    const { reports, sync, remove, offsets } = setup(["bank", "other", "card"]);
    reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
    reports.other = [bankAccount("b2", [debit("2026-03-27", -48_210)])];
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    for (const id of ["bank", "other", "card"]) await sync(id);
    expect(Object.values(await offsets())).toEqual([undefined, undefined]);
    await remove("other");
    // MemoryAccounts leaves the deleted bank's Transactions behind; matching no longer reads them.
    expect(Object.values(await offsets())).toEqual(["visa 2026-02", undefined]);
  });
});

it("starts a match again from fresh reads when another saved Offsets first", async () => {
  const { deps, reports, sync, offsets } = setup(["bank", "card"]);
  reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
  await sync("bank");
  reports.card = [
    cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
  ];
  const save = deps.offsets.save.bind(deps.offsets);
  let saves = 0;
  deps.offsets.save = async (...args) => {
    // Another match commits between this one's reads and its save.
    if (saves++ === 0)
      await save(userId, [], await deps.offsets.version(userId));
    return save(...args);
  };
  await sync("card");
  expect(saves).toBe(2);
  expect(Object.values(await offsets())).toEqual(["visa 2026-02"]);
});

describe("matching Offsets while another match runs", () => {
  /**
   * Runs `meanwhile` once, when the first match to save has read and decided but not yet saved:
   * the bank sync's match, as the tests arrange it.
   */
  const interleave = (
    deps: ReturnType<typeof setup>["deps"],
    meanwhile: () => Promise<void>,
  ) => {
    const save = deps.offsets.save.bind(deps.offsets);
    let first = true;
    deps.offsets.save = async (...args) => {
      if (first) {
        first = false;
        await meanwhile();
      }
      return save(...args);
    };
  };

  it("leaves no Offset to a Statement the card withdrew while the bank's match decided", async () => {
    const { deps, reports, sync, offsets } = setup(["bank", "card"]);
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    await sync("card");
    reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
    interleave(deps, async () => {
      // The card's match finds nothing to change: the debit has no Offset yet.
      reports.card = [cardAccount("visa", [])];
      await sync("card");
    });
    await sync("bank");
    expect(Object.values(await offsets())).toEqual([undefined]);
  });

  it("leaves no Offset to a card deleted while the bank's match decided", async () => {
    const { deps, reports, sync, remove, offsets } = setup(["bank", "card"]);
    reports.card = [
      cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
    ];
    await sync("card");
    reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
    interleave(deps, () => remove("card"));
    await sync("bank");
    expect(Object.values(await offsets())).toEqual([undefined]);
  });
});

it("keeps a sync succeeded when matching fails, and the next sync matches", async () => {
  const { deps, reports, sync, offsets } = setup(["bank", "card"]);
  reports.card = [
    cardAccount("visa", [statement("2026-02", 48_210, "2026-03-27")]),
  ];
  await sync("card");
  reports.bank = [bankAccount("b1", [debit("2026-03-27", -48_210)])];
  const list = deps.statements.list.bind(deps.statements);
  deps.statements.list = async () => {
    throw new Error("month is not a billing month");
  };
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await sync("bank");
  expect(logged).toHaveBeenCalledWith(
    "Offsets were not matched",
    expect.any(Error),
  );
  logged.mockRestore();
  expect(Object.values(await offsets())).toEqual([undefined]);
  deps.statements.list = list;
  await sync("card");
  expect(Object.values(await offsets())).toEqual(["visa 2026-02"]);
});
