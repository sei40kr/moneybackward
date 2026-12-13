import type {
  AccountId,
  ConnectionId,
  Transaction,
  TransactionId,
  UserId,
} from "@moneybackward/domain";
import type { Accounts, Transactions } from "./records";

/** The User's Transaction, when its Account is the one named and was found under the Connection named. */
export async function findTransaction(
  deps: { accounts: Accounts; transactions: Transactions },
  userId: UserId,
  ids: {
    connectionId: ConnectionId;
    accountId: AccountId;
    transactionId: TransactionId;
  },
): Promise<Transaction | undefined> {
  const [account, transaction] = await Promise.all([
    deps.accounts.find(userId, ids.accountId),
    deps.transactions.find(userId, ids.accountId, ids.transactionId),
  ]);
  return account?.connectionId === ids.connectionId ? transaction : undefined;
}
