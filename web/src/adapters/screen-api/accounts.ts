import type {
  Query,
  Transaction as ApiTransaction,
} from "../../generated/graphql";
import {
  type AccountsPort,
  err,
  type Transaction,
  type TransactionStatus,
} from "../../ports";
import type { Call } from "./call";

const TRANSACTIONS = `query ($accountId: ID!, $from: AWSDate!, $to: AWSDate!) {
  transactions(accountId: $accountId, from: $from, to: $to) {
    id status { kind postedOn } revisions { amount usedOn description recordedAt }
    offset { cardAccountId month }
  }
}`;

const TRANSACTION = `query ($connectionId: ID!, $accountId: ID!, $id: ID!) {
  transaction(connectionId: $connectionId, accountId: $accountId, id: $id) {
    id status { kind postedOn } revisions { amount usedOn description recordedAt }
    offset { cardAccountId month }
  }
}`;

function status({
  kind,
  postedOn,
}: ApiTransaction["status"]): TransactionStatus {
  return kind === "posted" ? { kind, postedOn } : { kind };
}

function fromApi(t: ApiTransaction): Transaction {
  const [current, ...older] = t.revisions.map((r) => ({
    ...r,
    recordedAt: new Date(r.recordedAt),
  }));
  if (!current) throw new Error(`Transaction ${t.id} has no Revision`);
  return {
    id: t.id,
    status: status(t.status),
    revisions: [current, ...older],
    offset: t.offset ? { ...t.offset } : null,
  };
}

export function createScreenApiAccounts(call: Call): AccountsPort {
  return {
    async list() {
      const result = await call(
        "query { accounts { id connectionId kind name } }",
        undefined,
        (data: Pick<Query, "accounts">) => data.accounts,
      );
      return result.ok ? result : err("failed");
    },
    async transactions(accountId, { from, to }) {
      const result = await call(
        TRANSACTIONS,
        { accountId, from, to },
        (data: Pick<Query, "transactions">) => data.transactions.map(fromApi),
      );
      return result.ok ? result : err("failed");
    },
    async transaction(connectionId, accountId, id) {
      const result = await call(
        TRANSACTION,
        { connectionId, accountId, id },
        (data: Pick<Query, "transaction">) =>
          data.transaction ? fromApi(data.transaction) : null,
      );
      return result.ok ? result : err("failed");
    },
  };
}
