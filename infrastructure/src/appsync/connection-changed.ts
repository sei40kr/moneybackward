import {
  type AppSyncIdentityCognito,
  type Context,
  extensions,
  type NONERequest,
  util,
} from "@aws-appsync/utils";

/**
 * Subscription.connectionChanged, an AppSync JS resolver on a NONE data source. It filters every
 * change on the server to the subscriber's own Cognito sub, so no argument a client sends can
 * reach another User's Connections (docs/adr/0008).
 */
export function request(): NONERequest {
  return { payload: null };
}

export function response(ctx: Context) {
  // Only user pool callers reach the field: it is not marked @aws_iam.
  const { sub } = ctx.identity as AppSyncIdentityCognito;
  extensions.setSubscriptionFilter(
    util.transform.toSubscriptionFilter({ userId: { eq: sub } }),
  );
  return null;
}
