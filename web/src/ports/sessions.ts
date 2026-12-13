import type { Result } from "./result";

/** One of the signed-in User's Sessions: a device signed in, until it is logged out or expires. */
export type OpenSession = {
  readonly id: string;
  /** The browser and operating system, as Cognito reads them from the user agent. */
  readonly device: string | null;
  /** The country of its last use, a name or an ISO 3166 code; null when it is not known. */
  readonly country: string | null;
  readonly lastUsedAt: Date;
  /** This device's own. */
  readonly current: boolean;
};

/** The signed-in User's Sessions. Logging one out makes its tokens stop working. */
export interface SessionsPort {
  /** The one used last first. */
  list(): Promise<Result<OpenSession[], "failed">>;
  /** Each returns the Sessions left, as list does. */
  logOut(id: string): Promise<Result<OpenSession[], "failed">>;
  logOutOthers(): Promise<Result<OpenSession[], "failed">>;
}
