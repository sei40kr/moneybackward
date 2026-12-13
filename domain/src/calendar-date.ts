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

/** The day `days` after `date`, or before it when negative. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  // The slice of an ISO instant is always a valid YYYY-MM-DD.
  return at.toISOString().slice(0, 10) as CalendarDate;
}

/** The day `at` falls on, on the Japanese calendar. */
export function dayInJapan(at: Date): CalendarDate {
  // Japan keeps no daylight saving. The slice of an ISO instant is always a valid YYYY-MM-DD.
  return new Date(at.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10) as CalendarDate;
}

/** The fewest days that include every range given; undefined for none. */
export function spanOf(ranges: readonly DateRange[]): DateRange | undefined {
  // `YYYY-MM-DD` sorts as text in date order.
  const days = ranges.flatMap(({ from, to }) => [from, to]).sort();
  const [from] = days;
  const to = days.at(-1);
  return from && to && { from, to };
}

export function overlaps(a: DateRange, b: DateRange): boolean {
  return a.from <= b.to && b.from <= a.to;
}
