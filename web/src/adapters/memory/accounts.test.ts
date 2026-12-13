import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAccounts } from "./accounts";
import { demoInstitution, type Seed, type SeedConnection } from "./seed";
import { load, update } from "./state";

const transaction = (id: string) => ({
  id,
  status: "posted" as const,
  amount: -3480,
  usedDaysAgo: 1,
  revisions: [{ description: "AMAZON.CO.JP", recordedMinutesAgo: 60 }] as const,
});
/** One Connection with one card Account holding one Transaction; `n` tells their ULIDs apart. */
const connection = (name: string, n: number): SeedConnection => ({
  id: `01M6A6FT00000000000000000${n}`,
  name,
  status: { kind: "healthy" },
  accounts: [
    {
      id: `01M6CRWH00000000000000000${n}`,
      kind: "card",
      name,
      transactions: [transaction(`01M8QEDC00000000000000000${n}`)],
    },
  ],
});
const seed: Seed = {
  users: [
    {
      email: "taro@example.com",
      password: "pw",
      connections: [connection("カード", 1), connection("別のカード", 2)],
    },
    {
      email: "hanako@example.com",
      password: "pw",
      connections: [connection("花子のカード", 3)],
    },
  ],
  institutions: [demoInstitution],
};
const accounts = createMemoryAccounts(seed);

const signIn = (email: string | null) =>
  update(seed, (state) => {
    state.session = email;
  });
/** The IDs the memory state minted for the User's `n`th Account and its Transaction. */
const held = (email: string, n: number) => {
  const state = load(seed);
  const account = state.accounts[email]?.[n];
  if (!account) throw new Error("no Account");
  const id = state.transactions[account.id]?.[0]?.id ?? "";
  return [account.connectionId, account.id, id] as const;
};

describe("the memory port's transaction", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    signIn("taro@example.com");
  });

  it("reads the User's Transaction by its Connection, Account and ID", async () => {
    const result = await accounts.transaction(...held("taro@example.com", 0));
    expect(result).toMatchObject({
      ok: true,
      value: {
        status: { kind: "posted" },
        revisions: [{ amount: -3480, description: "AMAZON.CO.JP" }],
      },
    });
  });

  it("is null under another Connection, another Account or another ID", async () => {
    const [connectionId, accountId, id] = held("taro@example.com", 0);
    const [otherConnection, otherAccount, otherId] = held(
      "taro@example.com",
      1,
    );
    for (const ids of [
      [otherConnection, accountId, id],
      [connectionId, otherAccount, id],
      [connectionId, accountId, otherId],
    ] as const) {
      expect(await accounts.transaction(...ids)).toEqual({
        ok: true,
        value: null,
      });
    }
  });

  it("is null for another User's Transaction", async () => {
    const theirs = held("hanako@example.com", 0);
    expect(await accounts.transaction(...theirs)).toEqual({
      ok: true,
      value: null,
    });
  });

  it("fails when nobody is signed in", async () => {
    const ids = held("taro@example.com", 0);
    signIn(null);
    expect(await accounts.transaction(...ids)).toEqual({
      ok: false,
      error: "failed",
    });
  });
});
