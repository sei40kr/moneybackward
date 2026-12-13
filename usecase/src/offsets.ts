import {
  type DateRange,
  isDeleting,
  matchingSpans,
  matchOffsets,
  type UserId,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { Accounts, Offsets, Statements, Transactions } from "./records";

export type MatchDeps = {
  connections: Pick<Connections, "list">;
  accounts: Pick<Accounts, "list">;
  statements: Pick<Statements, "list">;
  transactions: Pick<Transactions, "inPeriod">;
  offsets: Offsets;
};

/** How many times a match starts again after another match saved first. */
const MATCH_ATTEMPTS = 5;

/**
 * Matches the User's bank Transactions to their card Statements over every day whose Offsets could
 * depend on `around`, and saves the Offsets that change (docs/adr/0014). The Accounts of a
 * Connection the User is deleting take no part, as if gone already. Running it again changes no
 * Offset.
 *
 * Every match ends by moving the User's Offsets version on from the one it read, even when it
 * changes nothing; one that finds the version moved starts again from fresh reads. So the match
 * that saves last read after every other match saved, and none decided on older data can land
 * after it.
 */
export async function matchOffsetsAround(
  deps: MatchDeps,
  userId: UserId,
  around: readonly DateRange[],
  signal?: AbortSignal,
): Promise<void> {
  for (let attempt = 1; attempt <= MATCH_ATTEMPTS; attempt++) {
    const version = await deps.offsets.version(userId);
    const [connections, accounts, stored] = await Promise.all([
      deps.connections.list(userId),
      deps.accounts.list(userId),
      deps.statements.list(userId),
    ]);
    const live = new Set(
      connections
        .filter(({ connection }) => !isDeleting(connection))
        .map(({ connection }) => connection.id),
    );
    const kept = accounts.filter((account) => live.has(account.connectionId));
    const cards = new Set(
      kept.filter((a) => a.kind === "card").map((a) => a.id),
    );
    const statements = stored.filter((s) => cards.has(s.accountId));
    const spans = matchingSpans(statements, around);
    const banks = kept.filter((account) => account.kind === "bank");
    const transactions = (
      await Promise.all(
        banks.flatMap((bank) =>
          spans.map((span) =>
            deps.transactions.inPeriod(userId, bank.id, span),
          ),
        ),
      )
    ).flat();
    const changed = matchOffsets({ statements, transactions });
    if (await deps.offsets.save(userId, changed, version, signal)) return;
  }
  throw new Error("Other matches kept saving Offsets first");
}
