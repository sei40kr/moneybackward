import {
  type CalendarDate,
  calendarDate,
  type Yen,
  yen,
} from "@moneybackward/domain";

/** Readers for `fromItem`. A corrupt item is a bug, so each throws instead of returning a Result. */
export type Item = Record<string, unknown>;

export function record(value: unknown, what: string): Item {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what} is not a map`);
  }
  return value as Item;
}

export function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new Error(`${what} is not a string`);
  return value;
}

export function bytes(value: unknown, what: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error(`${what} is not binary`);
  return value;
}

export function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  return value;
}

export function oneOf<T extends string>(
  allowed: readonly T[],
  value: unknown,
  what: string,
): T {
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw new Error(`${what} is not one of ${allowed.join(", ")}`);
  }
  return value as T;
}

export function amount(value: unknown, what: string): Yen {
  const parsed = typeof value === "number" ? yen(value) : undefined;
  if (!parsed?.ok) throw new Error(`${what} is not a whole yen amount`);
  return parsed.value;
}

export function day(value: unknown, what: string): CalendarDate {
  const parsed = calendarDate(text(value, what));
  if (!parsed.ok) throw new Error(`${what} is not a YYYY-MM-DD date`);
  return parsed.value;
}

export function instant(value: unknown, what: string): Date {
  const date = new Date(text(value, what));
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
    throw new Error(`${what} is not a UTC ISO-8601 instant`);
  }
  return date;
}

/** The part of a key after `prefix`. */
export function keyPart(item: Item, key: "PK" | "SK", prefix: string): string {
  const value = text(item[key], key);
  if (!value.startsWith(prefix)) throw new Error(`${key} lacks "${prefix}"`);
  return value.slice(prefix.length);
}

export function expectType(item: Item, type: string): void {
  if (item.type !== type) throw new Error(`Item is not a ${type}`);
}
