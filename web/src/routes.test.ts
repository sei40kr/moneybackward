import { readFileSync } from "node:fs";
import { accountId, connectionId, transactionId } from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { seed } from "./adapters/memory/seed";
import {
  afterSignIn,
  challengeHref,
  parseChallengeRoute,
  connectionHref,
  parseConnectionRoute,
  parseTransactionsRoute,
  transactionHref,
  transactionsHref,
  loginHref,
} from "./routes";

const viewerRequest = new Function(
  `${readFileSync(new URL("../viewer-request.js", import.meta.url), "utf8")}\nreturn handler;`,
)() as (event: { request: { uri: string } }) => { uri: string };

/** The file CloudFront answers a path with. */
const served = (path: string) =>
  viewerRequest({ request: { uri: new URL(path, "https://x").pathname } }).uri;

const account = {
  id: "01M6CRWH005SYQ239ZZK26MEC3",
  connectionId: "01M6A6FT00DD585QCZE60BQVAD",
};
const transaction = "01M8QEDC00W2KS0VGJ3SB66W3S";

describe("Transactions routes", () => {
  it("name the Account and Transaction in the path, and only the month in the query", () => {
    expect(transactionsHref(account, "2026-11")).toBe(
      "/connections/01M6A6FT00DD585QCZE60BQVAD/accounts/01M6CRWH005SYQ239ZZK26MEC3/transactions/?month=2026-11",
    );
    expect(transactionHref(account, transaction)).toBe(
      `/connections/${account.connectionId}/accounts/${account.id}/transactions/${transaction}/`,
    );
  });

  it("read back the IDs they were built from", () => {
    expect(
      parseTransactionsRoute(
        new URL(transactionsHref(account, "2026-11"), "https://x").pathname,
      ),
    ).toEqual({
      connectionId: account.connectionId,
      accountId: account.id,
      transactionId: null,
    });
    expect(
      parseTransactionsRoute(transactionHref(account, transaction)),
    ).toEqual({
      connectionId: account.connectionId,
      accountId: account.id,
      transactionId: transaction,
    });
    expect(parseTransactionsRoute("/connections/")).toBeNull();
    expect(parseTransactionsRoute("/connections/new/")).toBeNull();
    expect(
      parseTransactionsRoute("/connections/%E0/accounts/a/transactions/"),
    ).toBeNull();
  });
});

describe("a Connection's route", () => {
  it("names the Connection alone, and reads it back", () => {
    expect(connectionHref(account.connectionId)).toBe(
      "/connections/01M6A6FT00DD585QCZE60BQVAD/",
    );
    expect(parseConnectionRoute(connectionHref(account.connectionId))).toBe(
      account.connectionId,
    );
    expect(
      parseConnectionRoute("/connections/01M6A6FT00DD585QCZE60BQVAD"),
    ).toBe(account.connectionId);
  });

  it("is not the list, the page that adds one, or a page under a Connection", () => {
    expect(parseConnectionRoute("/connections/")).toBeNull();
    expect(parseConnectionRoute("/connections/new/")).toBeNull();
    expect(parseConnectionRoute(transactionsHref(account))).toBeNull();
    expect(parseConnectionRoute("/connections/%E0/")).toBeNull();
  });
});

describe("a Challenge's route", () => {
  it("sits under its Connection, and reads the Connection back", () => {
    const href = challengeHref(account.connectionId);
    expect(href).toBe("/connections/01M6A6FT00DD585QCZE60BQVAD/challenge/");
    expect(parseChallengeRoute(href)).toBe(account.connectionId);
    expect(parseConnectionRoute(href)).toBeNull();
    expect(
      parseChallengeRoute(connectionHref(account.connectionId)),
    ).toBeNull();
    expect(parseChallengeRoute("/connections/%E0/challenge/")).toBeNull();
  });
});

describe("viewer-request.js", () => {
  it("serves any Connection's Challenge page, and its RSC payloads, from the one exported for the ID _", () => {
    const page = challengeHref(account.connectionId);
    expect(served(page)).toBe("/connections/_/challenge/index.html");
    expect(served(page.slice(0, -1))).toBe(
      "/connections/_/challenge/index.html",
    );
    expect(served(`${page}index.txt`)).toBe(
      "/connections/_/challenge/index.txt",
    );
  });

  it("serves any Connection's page, and its RSC payloads, from the one exported for the ID _", () => {
    const page = connectionHref(account.connectionId);
    expect(served(page)).toBe("/connections/_/index.html");
    expect(served(page.slice(0, -1))).toBe("/connections/_/index.html");
    expect(served(`${page}index.txt`)).toBe("/connections/_/index.txt");
    expect(served(`${page}__next._tree.txt`)).toBe(
      "/connections/_/__next._tree.txt",
    );
  });

  it("serves any Account's and Transaction's page from the one exported for the IDs _", () => {
    expect(served(transactionsHref(account, "2026-11"))).toBe(
      "/connections/_/accounts/_/transactions/index.html",
    );
    expect(served(transactionHref(account, transaction))).toBe(
      "/connections/_/accounts/_/transactions/_/index.html",
    );
    expect(
      served(
        `/connections/${account.connectionId}/accounts/${account.id}/transactions`,
      ),
    ).toBe("/connections/_/accounts/_/transactions/index.html");
  });

  it("serves their RSC payloads from the exported page's folder", () => {
    const list = transactionsHref(account);
    expect(served(`${list}index.txt`)).toBe(
      "/connections/_/accounts/_/transactions/index.txt",
    );
    expect(served(`${list}__next._tree.txt`)).toBe(
      "/connections/_/accounts/_/transactions/__next._tree.txt",
    );
    expect(served(`${transactionHref(account, transaction)}index.txt`)).toBe(
      "/connections/_/accounts/_/transactions/_/index.txt",
    );
  });

  it("leaves every other route to its own folder", () => {
    expect(served("/connections/")).toBe("/connections/index.html");
    expect(served("/connections/new")).toBe("/connections/new/index.html");
    expect(served("/connections/new/index.txt")).toBe(
      "/connections/new/index.txt",
    );
    expect(served("/connections/index.txt")).toBe("/connections/index.txt");
    expect(served("/login/")).toBe("/login/index.html");
    expect(served("/_next/static/chunks/main.js")).toBe(
      "/_next/static/chunks/main.js",
    );
  });
});

describe("the in-memory seed", () => {
  const connections = seed.users.flatMap((u) => u.connections ?? []);
  const accounts = connections.flatMap((c) => c.accounts ?? []);
  const transactions = accounts.flatMap((a) => a.transactions ?? []);

  it("gives every ID production's shape", () => {
    for (const { id } of connections) expect(connectionId(id).ok).toBe(true);
    for (const { id } of accounts) expect(accountId(id).ok).toBe(true);
    for (const { id } of transactions) {
      expect(transactionId(id).ok).toBe(true);
    }
    const ids = [...connections, ...accounts, ...transactions].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("signing in with next", () => {
  it("goes on to a path on this site, query included", () => {
    expect(afterSignIn(transactionsHref(account, "2026-11"))).toBe(
      transactionsHref(account, "2026-11"),
    );
    expect(afterSignIn("/settings/")).toBe("/settings/");
  });

  it("goes to 接続 for no next, or one that is not a path on this site", () => {
    for (const next of [
      null,
      "",
      "settings/",
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example/",
      "/\t/evil.example/",
      "javascript:alert(1)",
    ]) {
      expect(afterSignIn(next)).toBe("/connections/");
    }
  });

  it("reads back the next that loginHref sends", () => {
    const next = transactionsHref(account, "2026-11");
    const sent = new URL(loginHref(next), "https://x").searchParams.get("next");
    expect(sent).toBe(next);
    expect(afterSignIn(sent)).toBe(next);
  });
});
