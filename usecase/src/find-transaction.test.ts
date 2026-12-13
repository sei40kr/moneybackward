import type {
  AccountId,
  CalendarDate,
  ConnectionId,
  Transaction,
  TransactionId,
  UserId,
  Yen,
} from "@moneybackward/domain";
import { beforeEach, describe, expect, it } from "vitest";
import { findTransaction } from "./find-transaction";
import { MemoryAccounts, MemoryTransactions } from "./memory";

const userId = "u1" as UserId;
const connectionId = "c1" as ConnectionId;
const accountId = "a1" as AccountId;
const transaction: Transaction = {
  id: "t1" as TransactionId,
  accountId,
  status: { kind: "pending" },
  revisions: [
    {
      amount: -500 as Yen,
      usedOn: "2026-03-02" as CalendarDate,
      description: "コンビニ",
      recordedAt: new Date("2026-03-03T00:00:00.000Z"),
    },
  ],
};

describe("finding one Transaction", () => {
  const deps = {
    accounts: new MemoryAccounts(),
    transactions: new MemoryTransactions(),
  };
  beforeEach(async () => {
    for (const id of [accountId, "a2" as AccountId]) {
      await deps.accounts.save(userId, {
        id,
        connectionId,
        institutionKeyMac: id,
        kind: "bank",
        name: "普通預金",
      });
    }
    await deps.transactions.save(userId, [transaction]);
  });
  const find = (overrides: Partial<Parameters<typeof findTransaction>[2]>) =>
    findTransaction(deps, userId, {
      connectionId,
      accountId,
      transactionId: transaction.id,
      ...overrides,
    });

  it("finds it under its Connection and Account", async () => {
    expect(await find({})).toEqual(transaction);
  });

  it.each([
    ["another Connection", { connectionId: "c2" as ConnectionId }],
    ["another Account of the Connection", { accountId: "a2" as AccountId }],
    ["an Account that does not exist", { accountId: "a3" as AccountId }],
    ["another ID", { transactionId: "t2" as TransactionId }],
  ])("finds nothing under %s", async (_, overrides) => {
    expect(await find(overrides)).toBeUndefined();
  });

  it("finds nothing of another User's", async () => {
    expect(
      await findTransaction(deps, "u2" as UserId, {
        connectionId,
        accountId,
        transactionId: transaction.id,
      }),
    ).toBeUndefined();
  });
});
