import {
  type DynamoDBDocumentClient,
  GetCommand,
  type PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  AccountId,
  BillingMonth,
  CalendarDate,
  ConnectionId,
  Transaction,
  TransactionId,
  UserId,
  Yen,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { localTable } from "./local";
import {
  DynamoDbAccounts,
  DynamoDbBalances,
  DynamoDbOffsets,
  DynamoDbStatements,
  DynamoDbTransactions,
} from "./records";

const table = localTable();
const user = "u1" as UserId;
const accountId = "a1" as AccountId;
const day = (text: string) => text as CalendarDate;

describe("DynamoDbAccounts", () => {
  const accounts = new DynamoDbAccounts(table.db, table.name);
  const account = {
    id: accountId,
    connectionId: "c1" as ConnectionId,
    institutionKeyMac: "h1",
    kind: "bank" as const,
    name: "普通預金",
  };

  it("replaces the Account saved under the same ID", async () => {
    await accounts.save(user, account);
    await accounts.save(user, { ...account, name: "当座預金" });
    const { Item } = await table.db.send(
      new GetCommand({
        TableName: table.name,
        Key: { PK: "USER#u1", SK: "ACCOUNT#a1" },
      }),
    );
    expect(Item?.name).toBe("当座預金");
  });

  it("finds the User's Account by ID, and the Accounts of one Connection", async () => {
    const finder = "u-find" as UserId;
    const second = {
      ...account,
      id: "a2" as AccountId,
      institutionKeyMac: "h2",
    };
    const elsewhere = {
      ...account,
      id: "a3" as AccountId,
      connectionId: "c2" as ConnectionId,
    };
    for (const saved of [account, second, elsewhere]) {
      await accounts.save(finder, saved);
    }
    expect(await accounts.find(finder, second.id)).toEqual(second);
    expect(await accounts.find("u2" as UserId, second.id)).toBeUndefined();
    expect(await accounts.ofConnection(finder, account.connectionId)).toEqual([
      account,
      second,
    ]);
    expect(
      await accounts.ofConnection("u2" as UserId, account.connectionId),
    ).toEqual([]);
    expect(await accounts.list(finder)).toEqual([account, second, elsewhere]);
    expect(await accounts.list("u2" as UserId)).toEqual([]);
  });
});

describe("DynamoDbBalances", () => {
  it("keeps one Balance per Account and time", async () => {
    const balances = new DynamoDbBalances(table.db, table.name);
    const balance = {
      accountId,
      amount: 1000 as Yen,
      recordedAt: new Date("2026-03-01T00:00:00.000Z"),
    };
    await balances.record(user, balance);
    await balances.record(user, balance);
    await balances.record(user, {
      ...balance,
      recordedAt: new Date("2026-03-02T00:00:00.000Z"),
    });
    const { Items } = await table.db.send(
      new QueryCommand({
        TableName: table.name,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: { ":pk": "USER#u1", ":sk": "BALANCE#a1#" },
      }),
    );
    expect(Items?.map((item) => item.SK)).toEqual([
      "BALANCE#a1#2026-03-01T00:00:00.000Z",
      "BALANCE#a1#2026-03-02T00:00:00.000Z",
    ]);
  });
});

describe("DynamoDbTransactions", () => {
  const transactions = new DynamoDbTransactions(table.db, table.name);
  const transaction = (
    id: string,
    usedOn: string,
    owner = accountId,
  ): Transaction => ({
    id: id as TransactionId,
    accountId: owner,
    status: { kind: "pending" },
    revisions: [
      {
        amount: -500 as Yen,
        usedOn: day(usedOn),
        description: "x",
        recordedAt: new Date("2026-03-31T00:00:00.000Z"),
      },
    ],
  });

  it("finds the Account's Transactions in the period, in creation order", async () => {
    await transactions.save(user, [
      transaction("03", "2026-03-01"),
      transaction("01", "2026-03-31"),
      transaction("02", "2026-03-15"),
      transaction("00", "2026-02-28"),
      transaction("04", "2026-04-01"),
      transaction("05", "2026-03-15", "a10" as AccountId),
    ]);
    const found = await transactions.inPeriod(user, accountId, {
      from: day("2026-03-01"),
      to: day("2026-03-31"),
    });
    expect(found.map((t) => t.id)).toEqual(["01", "02", "03"]);
    expect(
      await transactions.inPeriod("u2" as UserId, accountId, {
        from: day("2026-03-01"),
        to: day("2026-03-31"),
      }),
    ).toEqual([]);
  });

  it("finds the usage date of the Account's oldest pending Transaction", async () => {
    const finder = "u-pending" as UserId;
    const posted = (id: string, usedOn: string): Transaction => ({
      ...transaction(id, usedOn),
      status: { kind: "posted", postedOn: day(usedOn) },
    });
    expect(
      await transactions.oldestPendingOn(finder, accountId),
    ).toBeUndefined();
    await transactions.save(finder, [
      posted("30", "2026-01-05"),
      transaction("31", "2026-03-10"),
      transaction("32", "2026-02-14"),
      { ...transaction("33", "2026-01-10"), status: { kind: "cancelled" } },
      transaction("34", "2026-01-01", "a10" as AccountId),
    ]);
    expect(await transactions.oldestPendingOn(finder, accountId)).toBe(
      "2026-02-14",
    );
    expect(
      await transactions.oldestPendingOn("u2" as UserId, accountId),
    ).toBeUndefined();
  });

  it("finds the User's Transaction by ID, only under its Account", async () => {
    const own = transaction("20", "2026-06-01");
    // Not minted so in practice; shows the index alone never decides whose it is.
    const others = { ...own, accountId: "a20" as AccountId };
    await transactions.save(user, [own]);
    await transactions.save("u2" as UserId, [others]);
    expect(await transactions.find(user, accountId, own.id)).toEqual(own);
    expect(
      await transactions.find(user, "a2" as AccountId, own.id),
    ).toBeUndefined();
    expect(
      await transactions.find("u2" as UserId, "a20" as AccountId, own.id),
    ).toEqual(others);
    expect(
      await transactions.find("u3" as UserId, accountId, own.id),
    ).toBeUndefined();
    expect(
      await transactions.find(user, accountId, "21" as TransactionId),
    ).toBeUndefined();
  });

  it("replaces a Transaction saved again under its ID", async () => {
    const before = transaction("10", "2026-05-01");
    await transactions.save(user, [before]);
    const after: Transaction = { ...before, status: { kind: "cancelled" } };
    await transactions.save(user, [after]);
    expect(
      await transactions.inPeriod(user, accountId, {
        from: day("2026-05-01"),
        to: day("2026-05-01"),
      }),
    ).toEqual([after]);
  });

  it("writes no further Transaction once the sync's deadline aborts it", async () => {
    const deadline = new AbortController();
    let sent = 0;
    // Passes the deadline while the second Transaction is written.
    const racing = new DynamoDbTransactions(
      {
        send: (command: PutCommand) => {
          if (++sent === 2) deadline.abort(new Error("ran out of time"));
          return table.db.send(command);
        },
      } as unknown as DynamoDBDocumentClient,
      table.name,
    );
    const owner = "u-deadline" as UserId;
    await expect(
      racing.save(
        owner,
        [
          transaction("30", "2026-07-01"),
          transaction("31", "2026-07-02"),
          transaction("32", "2026-07-03"),
        ],
        deadline.signal,
      ),
    ).rejects.toThrow("ran out of time");
    const written = await transactions.inPeriod(owner, accountId, {
      from: day("2026-07-01"),
      to: day("2026-07-03"),
    });
    expect(written.map((t) => t.id)).toEqual(["30", "31"]);
  });
});

describe("removing an Account", () => {
  const remover = "u-remove" as UserId;
  const accounts = new DynamoDbAccounts(table.db, table.name);
  const balances = new DynamoDbBalances(table.db, table.name);
  const transactions = new DynamoDbTransactions(table.db, table.name);
  const keysOf = async () =>
    (
      await table.db.send(
        new QueryCommand({
          TableName: table.name,
          KeyConditionExpression: "PK = :pk",
          ExpressionAttributeValues: { ":pk": "USER#u-remove" },
        }),
      )
    ).Items?.map((item) => item.SK);
  const seed = async (id: string) => {
    const account = {
      id: id as AccountId,
      connectionId: "c1" as ConnectionId,
      institutionKeyMac: id,
      kind: "bank" as const,
      name: "普通預金",
    };
    await accounts.save(remover, account);
    // More than one batch of deletes.
    for (let n = 0; n < 30; n++) {
      await balances.record(remover, {
        accountId: account.id,
        amount: n as Yen,
        recordedAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
      });
    }
    const transaction: Transaction = {
      id: `${id}-t1` as TransactionId,
      accountId: account.id,
      status: { kind: "pending" },
      revisions: [
        {
          amount: -1 as Yen,
          usedOn: day("2026-01-01"),
          description: "x",
          recordedAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    };
    await transactions.save(remover, [transaction]);
    await new DynamoDbStatements(table.db, table.name).save(remover, [
      {
        accountId: account.id,
        month: "2026-01" as BillingMonth,
        amount: 1 as Yen,
        debitOn: day("2026-02-10"),
      },
    ]);
  };

  it("deletes its Balances, its Transactions, its Statements and itself, and nothing of another Account", async () => {
    await seed("ra1");
    await seed("ra2");
    await accounts.remove(remover, "ra1" as AccountId);
    const left = await keysOf();
    expect(left?.filter((sk: string) => sk.includes("ra1"))).toEqual([]);
    expect(left?.filter((sk: string) => sk.includes("ra2"))).toHaveLength(33);
    // Again, for a retry: nothing left to delete is no failure.
    await accounts.remove(remover, "ra1" as AccountId);
  });
});

describe("DynamoDbStatements", () => {
  const statements = new DynamoDbStatements(table.db, table.name);
  const owner = "u-statements" as UserId;
  const statement = (account: string, month: string, amount: number) => ({
    accountId: account as AccountId,
    month: month as BillingMonth,
    amount: amount as Yen,
    debitOn: day(`${month}-10`),
  });

  it("keeps one Statement per card and month, and removes those asked", async () => {
    const many = Array.from({ length: 30 }, (_, n) =>
      statement("c1", `20${String(n + 10)}-01`, n),
    );
    await statements.save(owner, [...many, statement("c2", "2026-11", 5)]);
    await statements.save(owner, [statement("c1", "2010-01", 7)]);
    expect(await statements.ofAccount(owner, "c2" as AccountId)).toEqual([
      statement("c2", "2026-11", 5),
    ]);
    const all = await statements.list(owner);
    expect(all).toHaveLength(31);
    expect(all[0]).toEqual(statement("c1", "2010-01", 7));
    await statements.remove(owner, many);
    expect(await statements.list(owner)).toEqual([
      statement("c2", "2026-11", 5),
    ]);
    expect(await statements.list("u-none" as UserId)).toEqual([]);
  });
});

describe("DynamoDbOffsets", () => {
  const transactions = new DynamoDbTransactions(table.db, table.name);
  const offsets = new DynamoDbOffsets(table.db, table.name);
  const bank = "01M6CRWH005SYQ239ZZK26MEC3" as AccountId;
  const card = "01M6CRWH005SYQ239ZZK26MEC4" as AccountId;
  const debit = (id: string): Transaction => ({
    id: id as TransactionId,
    accountId: bank,
    status: { kind: "posted", postedOn: undefined },
    revisions: [
      {
        amount: -48_210 as Yen,
        usedOn: day("2026-12-10"),
        description: "ｶｰﾄﾞ",
        recordedAt: new Date("2026-12-10T00:00:00Z"),
      },
    ],
  });
  const paid = (transaction: Transaction): Transaction => ({
    ...transaction,
    offset: { cardAccountId: card, month: "2026-11" as BillingMonth },
  });

  it("sets and removes Offsets only while the version stands", async () => {
    const owner = "u-offsets" as UserId;
    const t = debit("01M6CRWH005SYQ239ZZK26MTX1");
    await transactions.save(owner, [t]);
    expect(await offsets.version(owner)).toBe(0);

    expect(await offsets.save(owner, [paid(t)], 0)).toBe(true);
    expect(await offsets.version(owner)).toBe(1);
    // A match that read version 0 lost: it writes nothing.
    expect(await offsets.save(owner, [t], 0)).toBe(false);
    expect(await transactions.find(owner, bank, t.id)).toEqual(paid(t));

    expect(await offsets.save(owner, [t], 1)).toBe(true);
    expect(await transactions.find(owner, bank, t.id)).toEqual(t);
  });

  it("moves the version on with no Transactions, so a match that read before loses", async () => {
    const owner = "u-offsets-none" as UserId;
    expect(await offsets.save(owner, [], 0)).toBe(true);
    expect(await offsets.version(owner)).toBe(1);
    expect(await offsets.save(owner, [], 0)).toBe(false);
    expect(await offsets.save(owner, [], 1)).toBe(true);
    expect(await offsets.version(owner)).toBe(2);
  });

  it("changes nothing of a Transaction but its Offset", async () => {
    const owner = "u-offsets-keep" as UserId;
    const t = debit("01M6CRWH005SYQ239ZZK26MTX2");
    await transactions.save(owner, [t]);
    // A sync posts it between a match's read and its save.
    const posted: Transaction = {
      ...t,
      status: { kind: "posted", postedOn: day("2026-12-11") },
    };
    await transactions.save(owner, [posted]);
    expect(await offsets.save(owner, [paid(t)], 0)).toBe(true);
    expect(await transactions.find(owner, bank, t.id)).toEqual(paid(posted));
  });

  it("writes nothing for a Transaction deleted since it was read", async () => {
    const owner = "u-offsets-gone" as UserId;
    const kept = debit("01M6CRWH005SYQ239ZZK26MTX3");
    await transactions.save(owner, [kept]);
    const gone = debit("01M6CRWH005SYQ239ZZK26MTX4");
    expect(await offsets.save(owner, [paid(kept), paid(gone)], 0)).toBe(false);
    expect(await transactions.find(owner, bank, kept.id)).toEqual(kept);
    expect(await transactions.find(owner, bank, gone.id)).toBeUndefined();
    expect(await offsets.version(owner)).toBe(0);
  });

  it("saves more than one transaction holds, moving the version on for each part", async () => {
    const owner = "u-offsets-many" as UserId;
    const many = Array.from({ length: 150 }, (_, n) =>
      debit(`01M6CRWH005SYQ239ZZK26M${String(n).padStart(3, "0")}`),
    );
    await transactions.save(owner, many);
    expect(await offsets.save(owner, many.map(paid), 0)).toBe(true);
    expect(await offsets.version(owner)).toBe(2);
    const found = await transactions.inPeriod(owner, bank, {
      from: day("2026-12-10"),
      to: day("2026-12-10"),
    });
    expect(found.every((t) => t.offset?.cardAccountId === card)).toBe(true);
  });
});
