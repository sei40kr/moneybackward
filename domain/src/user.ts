import type { Brand } from "./brand";

/** The User's identity. Cognito owns everything else about them. */
export type UserId = Brand<string, "UserId">;
