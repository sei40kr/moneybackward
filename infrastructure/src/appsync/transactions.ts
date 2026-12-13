import {
  type AppSyncIdentityCognito,
  type Context,
  type DynamoDBQueryRequest,
  util,
} from "@aws-appsync/utils";

type Args = { accountId: string; from: string; to: string };

/**
 * Query.transactions, an AppSync JS resolver on the table, keyed by the caller's sub, so an Account
 * of another User has none. The bounds are ../dynamodb/keys.ts's transactionSkBounds; read
 * backwards, they give the latest usage date first, and the newest Transaction first within a day.
 * Each item holds every Revision of its Transaction, so serving them takes no further read.
 */
export function request(ctx: Context<Args>): DynamoDBQueryRequest {
  const { sub } = ctx.identity as AppSyncIdentityCognito;
  const { accountId, from, to } = ctx.arguments;
  if (accountId.includes("#")) util.error("invalidAccountId", "BadRequest");
  // AWSDate also takes a zone suffix, such as 2026-03-01+09:00, which no key holds.
  if (from.length !== 10 || to.length !== 10) {
    util.error("invalidDate", "BadRequest");
  }
  if (from > to) util.error("endsBeforeStart", "BadRequest");
  const prefix = `TRANSACTION#${accountId}#`;
  return {
    operation: "Query",
    query: {
      expression: "PK = :pk AND SK BETWEEN :from AND :to",
      expressionValues: util.dynamodb.toMapValues({
        ":pk": `USER#${sub}`,
        ":from": `${prefix}${from}#`,
        ":to": `${prefix}${to}$`,
      }),
    },
    // What a sync just stored must show at once.
    consistentRead: true,
    scanIndexForward: false,
    // shortcut: reads one page (1 MB), and nextToken is dropped, so a period past it (a few thousand
    // Transactions with their Revisions) silently loses its oldest days; page with nextToken once
    // one Account's month can come near that.
  };
}

type TransactionItem = {
  SK: string;
  status: { kind: string; postedOn?: string };
  revisions: {
    amount: number;
    usedOn: string;
    description: string;
    recordedAt: string;
  }[];
  offset?: { cardAccountId: string; month: string };
};

export function response(ctx: Context<Args>) {
  if (ctx.error) util.error(ctx.error.message, ctx.error.type);
  return (ctx.result.items as TransactionItem[]).map((item) => {
    const parts = item.SK.split("#");
    const current = item.revisions[0] as TransactionItem["revisions"][number];
    return {
      id: parts[parts.length - 1],
      status: { kind: item.status.kind, postedOn: item.status.postedOn },
      amount: current.amount,
      usedOn: current.usedOn,
      description: current.description,
      revisions: item.revisions,
      offset: item.offset,
    };
  });
}
