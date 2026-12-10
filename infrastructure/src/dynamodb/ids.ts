import type { TransactionId } from "@moneybackward/domain";
import { monotonicFactory } from "ulid";

/**
 * Monotonic ULIDs: IDs made in the same millisecond still sort in creation order, which the
 * Transaction sort key relies on. `now` is injectable so tests can pin the millisecond.
 */
export function transactionIdFactory(
  now: () => number = Date.now,
): () => TransactionId {
  const ulid = monotonicFactory();
  return () => ulid(now()) as TransactionId;
}
