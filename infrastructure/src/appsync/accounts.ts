import {
  type AppSyncIdentityCognito,
  type Context,
  type DynamoDBQueryRequest,
  util,
} from "@aws-appsync/utils";

/**
 * Query.accounts, an AppSync JS resolver on the table, keyed by the caller's Cognito sub alone
 * (docs/adr/0005). Key prefixes are those of ../dynamodb/keys.ts. Account.balance resolves each
 * Account's latest Balance (./account-balance.ts).
 */
export function request(ctx: Context): DynamoDBQueryRequest {
  const { sub } = ctx.identity as AppSyncIdentityCognito;
  return {
    operation: "Query",
    query: {
      expression: "PK = :pk AND begins_with(SK, :sk)",
      expressionValues: util.dynamodb.toMapValues({
        ":pk": `USER#${sub}`,
        ":sk": "ACCOUNT#",
      }),
    },
    // What a sync just stored must show at once.
    consistentRead: true,
    // shortcut: one page (1 MB) of Accounts, thousands of them; page with nextToken past that.
  };
}

type AccountItem = {
  SK: string;
  connectionId: string;
  kind: string;
  name: string;
};

export function response(ctx: Context) {
  if (ctx.error) util.error(ctx.error.message, ctx.error.type);
  return (ctx.result.items as AccountItem[]).map((item) => ({
    id: item.SK.slice("ACCOUNT#".length),
    connectionId: item.connectionId,
    kind: item.kind,
    name: item.name,
  }));
}
