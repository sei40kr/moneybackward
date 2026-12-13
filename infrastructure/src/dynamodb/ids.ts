import type {
  AccountId,
  ChallengeId,
  ConnectionId,
  TransactionId,
} from "@moneybackward/domain";
import { monotonicFactory, ulid } from "ulid";

/**
 * Monotonic ULIDs: IDs made in the same millisecond still sort in creation order, which the
 * Transaction sort key relies on. `now` is injectable so tests can pin the millisecond.
 */
export function transactionIdFactory(
  now: () => number = Date.now,
): () => TransactionId {
  const next = monotonicFactory();
  return () => next(now()) as TransactionId;
}

export const newConnectionId = () => ulid() as ConnectionId;
export const newAccountId = () => ulid() as AccountId;
export const newChallengeId = () => ulid() as ChallengeId;
