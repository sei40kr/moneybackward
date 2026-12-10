import type {
  Account,
  AccountId,
  Balance,
  CalendarDate,
  Client,
  ClientId,
  Connection,
  ConnectionId,
  Grant,
  Institution,
  Revision,
  Scope,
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
  clientFromItem,
  clientToItem,
  connectionFromItem,
  connectionToItem,
  grantFromItem,
  grantToItem,
  transactionFromItem,
  transactionToItem,
} from "./items";

const user = "u1" as UserId;
const date = (text: string) => text as CalendarDate;
const at = (iso: string) => new Date(iso);

const connection: Connection = {
  id: "c1" as ConnectionId,
  userId: user,
  institution: "bank-a" as Institution,
  name: "Salary account",
  status: { kind: "healthy" },
  lastSucceededAt: undefined,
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
            prompt: { kind: "oneTimePassword" },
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
            prompt: { kind: "captcha", image: "img-1" },
            expiresAt: at("2026-01-02T03:14:05.000Z"),
          },
        },
      },
    ],
    [
      "failing",
      { ...connection, status: { kind: "failing", reason: "siteChanged" } },
    ],
    [
      "paused",
      {
        ...connection,
        status: { kind: "paused", reason: "credentialsRejected" },
        lastSucceededAt: at("2026-01-01T00:00:00.000Z"),
      },
    ],
  ] as [string, Connection][])("survives a round trip: %s", (_, value) => {
    expect(connectionFromItem(connectionToItem(value))).toEqual(value);
  });

  it("leaves lastSucceededAt out while undefined", () => {
    expect(connectionToItem(connection)).not.toHaveProperty("lastSucceededAt");
  });

  it("throws on an unknown status", () => {
    const item = { ...connectionToItem(connection), status: { kind: "weird" } };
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
    const item = { ...balanceToItem(user, balance), amount: "12000" };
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

describe("Client", () => {
  it("survives a round trip and joins GSI1", () => {
    const client: Client = {
      id: "cl1" as ClientId,
      userId: user,
      name: "Budget app",
      kind: "public",
      redirectUris: ["https://example.com/cb", "app://cb"],
    };
    const item = clientToItem(client);
    expect(item).toMatchObject({ GSI1PK: "CLIENT#cl1", GSI1SK: "CLIENT" });
    expect(clientFromItem(item)).toEqual(client);
  });
});

describe("Grant", () => {
  const base: Omit<Grant, "accounts"> = {
    userId: user,
    clientId: "cl1" as ClientId,
    scopes: new Set<Scope>(["accounts", "transactions"]),
  };

  it.each([
    ["all Accounts", { ...base, accounts: { kind: "all" } }],
    [
      "chosen Accounts",
      { ...base, accounts: { kind: "chosen", ids: new Set(["a1", "a2"]) } },
    ],
    [
      "no chosen Account",
      {
        ...base,
        scopes: new Set(),
        accounts: { kind: "chosen", ids: new Set() },
      },
    ],
  ] as [string, Grant][])("survives a round trip: %s", (_, grant) => {
    expect(grantFromItem(grantToItem(grant))).toEqual(grant);
  });

  it("holds no DynamoDB sets, which cannot be empty", () => {
    const item = grantToItem({
      ...base,
      accounts: { kind: "chosen", ids: new Set(["a1" as AccountId]) },
    });
    expect(Array.isArray(item.scopes)).toBe(true);
    expect(item.accounts).toEqual({ kind: "chosen", ids: ["a1"] });
  });
});

it("rejects an item of another kind", () => {
  expect(() => accountFromItem(connectionToItem(connection))).toThrow();
});
