import type {
  Account,
  AccountId,
  Balance,
  CalendarDate,
  ChallengeId,
  Connection,
  ConnectionId,
  Revision,
  Transaction,
  TransactionId,
  UserId,
  Yen,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import {
  accountFromItem,
  accountToItem,
  balanceFromItem,
  balanceToItem,
  connectionFromItem,
  connectionToItem,
  transactionFromItem,
  transactionToItem,
} from "./items";

const user = "u1" as UserId;
const date = (text: string) => text as CalendarDate;
const at = (iso: string) => new Date(iso);

const connection: Connection = {
  id: "c1" as ConnectionId,
  userId: user,
  institution: "demo",
  name: "Salary account",
  status: { kind: "healthy" },
  lastSucceededAt: undefined,
  syncTime: { kind: "automatic" },
  notifiedFailure: undefined,
};

describe("Connection", () => {
  it.each([
    ["healthy and never synced", connection],
    [
      "healthy and synced",
      { ...connection, lastSucceededAt: at("2026-01-02T03:04:05.000Z") },
    ],
    [
      "awaiting a one-time password",
      {
        ...connection,
        status: {
          kind: "awaitingChallenge",
          challenge: {
            id: "ch1" as ChallengeId,
            imageGeneration: 0,
            kind: "oneTimePassword",
            hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
            expiresAt: at("2026-01-02T03:14:05.000Z"),
          },
        },
      },
    ],
    [
      "awaiting a CAPTCHA",
      {
        ...connection,
        status: {
          kind: "awaitingChallenge",
          challenge: {
            id: "ch2" as ChallengeId,
            imageGeneration: 0,
            kind: "captcha",
            hint: undefined,
            expiresAt: at("2026-01-02T03:14:05.000Z"),
          },
        },
      },
    ],
    [
      "awaiting an answer to a question",
      {
        ...connection,
        status: {
          kind: "awaitingChallenge",
          challenge: {
            id: "ch4" as ChallengeId,
            imageGeneration: 0,
            kind: "question",
            hint: "カード裏面のセキュリティコード（3桁）を入力してください。",
            expiresAt: at("2026-01-02T03:14:05.000Z"),
          },
        },
      },
    ],
    ...[true, false].map(
      (qrCode) =>
        [
          `awaiting an approval${qrCode ? " by QR code" : ""}`,
          {
            ...connection,
            status: {
              kind: "awaitingChallenge",
              challenge: {
                id: "ch3" as ChallengeId,
                imageGeneration: 2,
                kind: "approval",
                qrCode,
                hint: "アプリで承認してください。",
                expiresAt: at("2026-01-02T03:14:05.000Z"),
              },
            },
          } as Connection,
        ] as const,
    ),
    [
      "failing",
      { ...connection, status: { kind: "failing", reason: "siteChanged" } },
    ],
    [
      "failing, having told the User of another failure",
      {
        ...connection,
        status: { kind: "failing", reason: "institutionUnavailable" },
        notifiedFailure: "siteChanged",
      },
    ],
    [
      "paused",
      {
        ...connection,
        status: { kind: "paused", reason: "credentialsRejected" },
        lastSucceededAt: at("2026-01-01T00:00:00.000Z"),
      },
    ],
    [
      "syncing at a time the User chose",
      {
        ...connection,
        syncTime: { kind: "chosen", at: { hour: 0, minute: 59 } },
      },
    ],
  ] as [string, Connection][])("survives a round trip: %s", (_, value) => {
    expect(connectionFromItem(connectionToItem(value))).toEqual(value);
  });

  it("reads an item saved without a sync time as automatic", () => {
    const { syncTime: _, ...item } = connectionToItem(connection);
    expect(connectionFromItem(item)).toEqual(connection);
  });

  it("leaves lastSucceededAt out while undefined", () => {
    expect(connectionToItem(connection)).not.toHaveProperty("lastSucceededAt");
  });

  it("throws on an Institution MoneyBackward does not support", () => {
    const item = { ...connectionToItem(connection), institution: "bank-a" };
    expect(() => connectionFromItem(item)).toThrow();
  });

  it("reads a Challenge saved before its image had generations as the first", () => {
    const item = {
      ...connectionToItem(connection),
      status: {
        kind: "awaitingChallenge",
        challenge: {
          id: "ch1",
          kind: "captcha",
          expiresAt: "2026-01-02T03:14:05.000Z",
        },
      },
    };
    expect(connectionFromItem(item).status).toMatchObject({
      challenge: { imageGeneration: 0 },
    });
  });

  it("throws on a question without the question", () => {
    const item = {
      ...connectionToItem(connection),
      status: {
        kind: "awaitingChallenge",
        challenge: {
          id: "ch1",
          kind: "question",
          expiresAt: "2026-01-02T03:14:05.000Z",
        },
      },
    };
    expect(() => connectionFromItem(item)).toThrow();
  });

  it("throws on an unknown status", () => {
    const item = { ...connectionToItem(connection), status: { kind: "weird" } };
    expect(() => connectionFromItem(item)).toThrow();
  });

  it.each([
    ["an unknown kind", { kind: "weekly" }],
    ["an hour past the day", { kind: "chosen", at: { hour: 24, minute: 0 } }],
    [
      "a fraction of a minute",
      { kind: "chosen", at: { hour: 6, minute: 0.5 } },
    ],
  ])("throws on %s", (_, syncTime) => {
    const item = { ...connectionToItem(connection), syncTime };
    expect(() => connectionFromItem(item)).toThrow();
  });

  it("throws on a reason its status kind does not have", () => {
    const item = {
      ...connectionToItem(connection),
      status: { kind: "paused", reason: "siteChanged" },
    };
    expect(() => connectionFromItem(item)).toThrow();
  });
});

describe("Account", () => {
  it("survives a round trip", () => {
    const account: Account = {
      id: "a1" as AccountId,
      connectionId: connection.id,
      institutionKeyMac: "u5hJ0Qm2aJ4tYyQb3Zl5yA2b1N7c0Xr9vW8sT6pK4dE",
      kind: "card",
      name: "Card",
    };
    expect(accountFromItem(accountToItem(user, account))).toEqual(account);
  });
});

describe("Balance", () => {
  const balance: Balance = {
    accountId: "a1" as AccountId,
    amount: -12000 as Yen,
    recordedAt: at("2026-03-04T05:06:07.089Z"),
  };

  it("survives a round trip", () => {
    expect(balanceFromItem(balanceToItem(user, balance))).toEqual(balance);
  });

  it("throws on a malformed amount", () => {
    const item = {
      ...balanceToItem(user, balance),
      amount: "12000",
    };
    expect(() => balanceFromItem(item)).toThrow();
    expect(() => balanceFromItem({ ...item, amount: 1.5 })).toThrow();
  });
});

describe("Transaction", () => {
  const revision = (
    amount: number,
    description: string,
    recordedAt: string,
  ): Revision => ({
    amount: amount as Yen,
    usedOn: date("2026-02-28"),
    description,
    recordedAt: at(recordedAt),
  });
  const transaction: Transaction = {
    id: "01J0000000000000000000000A" as TransactionId,
    accountId: "a1" as AccountId,
    status: { kind: "posted", postedOn: date("2026-03-02") },
    revisions: [
      revision(-1080, "Coffee shop", "2026-03-02T00:00:00.000Z"),
      revision(-1000, "COFFEE", "2026-03-01T00:00:00.000Z"),
      revision(-1000, "", "2026-02-28T00:00:00.000Z"),
    ],
  };

  it.each([
    ["posted with several Revisions", transaction],
    [
      "posted without a posting date",
      { ...transaction, status: { kind: "posted", postedOn: undefined } },
    ],
    ["pending", { ...transaction, status: { kind: "pending" } }],
    ["cancelled", { ...transaction, status: { kind: "cancelled" } }],
  ] as [string, Transaction][])("survives a round trip: %s", (_, value) => {
    expect(transactionFromItem(transactionToItem(user, value))).toEqual(value);
  });

  it("joins GSI1 under its ID alone", () => {
    expect(transactionToItem(user, transaction)).toMatchObject({
      GSI1PK: "TRANSACTION#01J0000000000000000000000A",
      GSI1SK: "TRANSACTION",
    });
  });

  it("keys the item by the current usage date", () => {
    expect(transactionToItem(user, transaction).SK).toBe(
      "TRANSACTION#a1#2026-02-28#01J0000000000000000000000A",
    );
  });

  it("throws on a malformed date or amount", () => {
    const item = transactionToItem(user, transaction);
    const [first, ...rest] = item.revisions;
    const withFirst = (patch: object) => ({
      ...item,
      revisions: [{ ...first, ...patch }, ...rest],
    });
    expect(() =>
      transactionFromItem(withFirst({ usedOn: "2026-02-30" })),
    ).toThrow();
    expect(() =>
      transactionFromItem(withFirst({ usedOn: "2026/02/28" })),
    ).toThrow();
    expect(() => transactionFromItem(withFirst({ amount: "100" }))).toThrow();
    expect(() =>
      transactionFromItem(withFirst({ recordedAt: "yesterday" })),
    ).toThrow();
    expect(() =>
      transactionFromItem({
        ...item,
        status: { kind: "posted", postedOn: "2026-13-01" },
      }),
    ).toThrow();
  });

  it("throws on no Revisions", () => {
    expect(() =>
      transactionFromItem({
        ...transactionToItem(user, transaction),
        revisions: [],
      }),
    ).toThrow();
  });
});

it("rejects an item of another kind", () => {
  expect(() => accountFromItem(connectionToItem(connection))).toThrow();
});
