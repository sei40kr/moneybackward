import type { Brand } from "./brand";

/** Cognito's ID for a token session: the `sid` claim of every token issued under it. */
export type SessionId = Brand<string, "SessionId">;

/**
 * One sign-in of a User on a device, as Cognito tracks it, until it is logged out or its refresh
 * token expires.
 */
export type Session = {
  readonly id: SessionId;
  /** The browser and operating system, as Cognito reads them from the user agent, if it can. */
  readonly device?: string;
  /**
   * The country Cognito places the last use in, as Cognito gives it: a name such as "Japan", or an
   * ISO 3166 code. Its city is left out (docs/adr/0009).
   */
  readonly country?: string;
  readonly lastUsedAt: Date;
};
