import {
  type AppSyncIdentityCognito,
  type Context,
  type DynamoDBQueryRequest,
  util,
} from "@aws-appsync/utils";

/**
 * Account.balance, an AppSync JS resolver on the table: the Account's latest Balance. Its Balance
 * SKs sort by time (../dynamodb/keys.ts), so the last one is the latest. Keyed by the caller's sub.
 */
export function request(ctx: Context): DynamoDBQueryRequest {
  const { sub } = ctx.identity as AppSyncIdentityCognito;
  const { id } = ctx.source as { id: string };
  return {
    operation: "Query",
    query: {
      expression: "PK = :pk AND begins_with(SK, :sk)",
      expressionValues: util.dynamodb.toMapValues({
        ":pk": `USER#${sub}`,
        ":sk": `BALANCE#${id}#`,
      }),
    },
    // What a sync just stored must show at once.
    consistentRead: true,
    scanIndexForward: false,
    limit: 1,
  };
}

type BalanceItem = { SK: string; amount: number };

export function response(ctx: Context) {
  if (ctx.error) util.error(ctx.error.message, ctx.error.type);
  const [latest] = ctx.result.items as BalanceItem[];
  if (!latest) return null;
  const parts = latest.SK.split("#");
  return { amount: latest.amount, recordedAt: parts[parts.length - 1] };
}
