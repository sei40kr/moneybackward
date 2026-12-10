import type { Brand } from "./brand";
import { err, ok, type Result } from "./result";

/** A day on the Japanese calendar, as `YYYY-MM-DD`, with no time or zone. */
export type CalendarDate = Brand<string, "CalendarDate">;

export function calendarDate(
  text: string,
): Result<CalendarDate, "invalidDate"> {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return err("invalidDate");
  const [year, month, day] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject days that roll over, such as 2026-02-30.
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? ok(text as CalendarDate)
    : err("invalidDate");
}

/** Every day from `from` to `to`, both included. */
export type DateRange = { from: CalendarDate; to: CalendarDate };

export function dateRange(
  from: CalendarDate,
  to: CalendarDate,
): Result<DateRange, "endsBeforeStart"> {
  // `YYYY-MM-DD` sorts as text in date order.
  return from <= to ? ok({ from, to }) : err("endsBeforeStart");
}

export function includes(range: DateRange, date: CalendarDate): boolean {
  return range.from <= date && date <= range.to;
}
