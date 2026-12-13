import { type AccountsPort, err, ok, type Transaction } from "../../ports";
import type { Seed } from "./seed";
import { load, type StoredTransaction } from "./state";

const fromStored = ({ revisions, ...t }: StoredTransaction): Transaction => {
  const [current, ...older] = revisions.map((r) => ({
    ...r,
    recordedAt: new Date(r.recordedAt),
  }));
  if (!current) throw new Error(`Transaction ${t.id} has no Revision`);
  // A state saved before Offsets existed holds none.
  return { ...t, revisions: [current, ...older], offset: t.offset ?? null };
};

/** Answers as the Screen API does, in the same order. */
export function createMemoryAccounts(seed: Seed): AccountsPort {
  return {
    async list() {
      const { session, accounts } = load(seed);
      if (!session) return err("failed");
      return ok(accounts[session] ?? []);
    },
    async transactions(accountId, { from, to }) {
      const { session, accounts, transactions } = load(seed);
      if (!session) return err("failed");
      if (!accounts[session]?.some((a) => a.id === accountId)) return ok([]);
      const usedOn = (t: StoredTransaction) => t.revisions[0]?.usedOn ?? "";
      return ok(
        (transactions[accountId] ?? [])
          .filter((t) => from <= usedOn(t) && usedOn(t) <= to)
          // Newest first, then by usage date: the sort is stable.
          .toReversed()
          .toSorted((a, b) => usedOn(b).localeCompare(usedOn(a)))
          .map(fromStored),
      );
    },
    async transaction(connectionId, accountId, id) {
      const { session, accounts, transactions } = load(seed);
      if (!session) return err("failed");
      const held = accounts[session]?.some(
        (a) => a.id === accountId && a.connectionId === connectionId,
      );
      const found = held
        ? transactions[accountId]?.find((t) => t.id === id)
        : undefined;
      return ok(found ? fromStored(found) : null);
    },
  };
}
