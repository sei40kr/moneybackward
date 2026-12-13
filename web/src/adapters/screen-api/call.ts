import { err, ok, type Result } from "../../ports";

/** Runs a query and parses its data; fails with the first GraphQL error's message, or "failed". */
export type Call = <T, R>(
  query: string,
  variables: object | undefined,
  parse: (data: T) => R,
) => Promise<Result<R, string>>;

/**
 * The Screen API, AppSync, signed in with the User's Cognito ID token. A request's variables go
 * only into its body; no error carries them.
 */
export function screenApiCall(
  url: string,
  idToken: () => Promise<string>,
): Call {
  return async <T, R>(
    query: string,
    variables: object | undefined,
    parse: (data: T) => R,
  ): Promise<Result<R, string>> => {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: await idToken(),
        },
        body: JSON.stringify({ query, variables }),
      });
      const body = (await response.json()) as {
        data?: T | null;
        errors?: { message: string }[];
      };
      const [error] = body.errors ?? [];
      if (error) return err(error.message);
      return response.ok && body.data ? ok(parse(body.data)) : err("failed");
    } catch {
      return err("failed");
    }
  };
}
