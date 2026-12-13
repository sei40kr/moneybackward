import type { Account } from "./ports";

/** Where 明細 stands: an Account, and one of its Transactions when one is open. */
export type TransactionsRoute = {
  readonly connectionId: string;
  readonly accountId: string;
  readonly transactionId: string | null;
};

type AccountKey = Pick<Account, "id" | "connectionId">;

export const CONNECTIONS = "/connections/";
export const NEW_CONNECTION = "/connections/new/";
export const LOGIN = "/login/";

/**
 * The one set of IDs the static export builds each Connection's and Transactions page for. CloudFront, and the e2e
 * tests' server, answer any other IDs with that page (web/viewer-request.js), so screens read the
 * IDs from the address, never from the route's params.
 */
export const EXPORTED_IDS = "_";

const enc = encodeURIComponent;

const month = (m: string | undefined) => (m ? `?month=${m}` : "");

/** A Connection's own page: why its last sync failed, and its settings. */
export const connectionHref = (connectionId: string) =>
  `/connections/${enc(connectionId)}/`;

// `new` is the page that adds one, not a Connection's ID: the server mints no such ID.
const CONNECTION = /^\/connections\/(?!new\/?$)([^/]+)\/?$/;

/** The Connection a pathname names, or null if it is not a Connection's page. */
export function parseConnectionRoute(pathname: string): string | null {
  const match = CONNECTION.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** Where the User answers the Challenge a sync of the Connection waits on, or skips it. */
export const challengeHref = (connectionId: string) =>
  `/connections/${enc(connectionId)}/challenge/`;

const CHALLENGE = /^\/connections\/([^/]+)\/challenge\/?$/;

/** The Connection a pathname names, or null if it is not a Challenge page. */
export function parseChallengeRoute(pathname: string): string | null {
  const id = CHALLENGE.exec(pathname)?.[1];
  if (!id) return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return null;
  }
}

/** An Account's Transactions, over `m` (`YYYY-MM`) or by default this month. */
export const transactionsHref = (account: AccountKey, m?: string) =>
  `/connections/${enc(account.connectionId)}/accounts/${enc(account.id)}/transactions/${month(m)}`;

/** One Transaction, beside its Account's Transactions over `m`. */
export const transactionHref = (
  account: AccountKey,
  transactionId: string,
  m?: string,
) => `${transactionsHref(account)}${enc(transactionId)}/${month(m)}`;

const TRANSACTIONS =
  /^\/connections\/([^/]+)\/accounts\/([^/]+)\/transactions(?:\/([^/]+))?\/?$/;

/**
 * The Account and Transaction a pathname names, or null if it is not a Transactions page or an ID
 * in it is not percent-encoded right.
 */
export function parseTransactionsRoute(
  pathname: string,
): TransactionsRoute | null {
  const match = TRANSACTIONS.exec(pathname);
  if (!match?.[1] || !match[2]) return null;
  const dec = decodeURIComponent;
  try {
    return {
      connectionId: dec(match[1]),
      accountId: dec(match[2]),
      transactionId: match[3] ? dec(match[3]) : null,
    };
  } catch {
    return null;
  }
}

/** ログイン, sending the User on to `next` once they sign in. */
export const loginHref = (next: string) => `${LOGIN}?next=${enc(next)}`;

/**
 * Where to go after signing in: `next` when it is a path on this site, else 接続. A path starting
 * with `//` or `/\` would name another host, and anything without a leading `/` is not a path.
 */
export function afterSignIn(next: string | null): string {
  if (
    !next?.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\")
  ) {
    return CONNECTIONS;
  }
  // Belt and braces: a browser must also read it as this site's.
  const base = "https://moneybackward.invalid";
  return new URL(next, base).origin === base ? next : CONNECTIONS;
}
