import type { Brand } from "./brand";
import { err, ok, type Result } from "./result";

/** Signed whole yen: income is positive, spending negative. JPY has no minor unit. */
export type Yen = Brand<number, "Yen">;

export function yen(amount: number): Result<Yen, "notSafeInteger"> {
  return Number.isSafeInteger(amount)
    ? ok(amount as Yen)
    : err("notSafeInteger");
}
