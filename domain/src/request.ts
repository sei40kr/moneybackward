import type { Brand } from "./brand";
import { err, ok, type Result } from "./result";

/**
 * A UUID a client chooses once per request, in lower case: it makes the request idempotent and never
 * becomes an ID.
 */
export type RequestId = Brand<string, "RequestId">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One spelling per request, so a resend in other letter case is still the same request. */
export const requestId = (value: string): Result<RequestId, "invalidId"> =>
  UUID.test(value) ? ok(value.toLowerCase() as RequestId) : err("invalidId");
