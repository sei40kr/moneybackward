import type { Context, NONERequest } from "@aws-appsync/utils";

/**
 * Mutation.publishConnectionChange, an AppSync JS resolver on a NONE data source: it stores
 * nothing and hands its input to the subscribers (./connection-changed.ts). Only IAM callers reach
 * it, and only the sync's role may (docs/adr/0008).
 */
export function request(ctx: Context): NONERequest {
  return { payload: ctx.args.input };
}

export function response(ctx: Context) {
  return ctx.result;
}
