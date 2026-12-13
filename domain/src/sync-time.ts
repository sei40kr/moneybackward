/** A time of day on Japan time, which keeps no daylight saving. */
export type TimeOfDay = { hour: number; minute: number };

/**
 * When a Connection's scheduled sync starts each day. Automatic is a minute from 06:00 to 06:59
 * that the Connection's ID picks, so Connections do not all start at once; chosen is the User's.
 */
export type SyncTime =
  { kind: "automatic" } | { kind: "chosen"; at: TimeOfDay };

/** Whether `at` is a minute of a day: hour 0 to 23, minute 0 to 59. */
export const isTimeOfDay = ({ hour, minute }: TimeOfDay): boolean =>
  Number.isInteger(hour) &&
  Number.isInteger(minute) &&
  hour >= 0 &&
  hour < 24 &&
  minute >= 0 &&
  minute < 60;

const AUTOMATIC_FROM_HOUR = 6;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The time of day `syncTime` names for the Connection `id`: the same at every call. */
export function syncTimeOfDay(syncTime: SyncTime, id: string): TimeOfDay {
  if (syncTime.kind === "chosen") return syncTime.at;
  return { hour: AUTOMATIC_FROM_HOUR, minute: fnv1a(id) % 60 };
}

/** The first moment after `now` that is `at` on Japan time. */
export function nextTimeOfDay(at: TimeOfDay, now: Date): Date {
  const jstMidnight =
    Math.floor((now.getTime() + JST_OFFSET_MS) / DAY_MS) * DAY_MS -
    JST_OFFSET_MS;
  const today = jstMidnight + (at.hour * 60 + at.minute) * 60 * 1000;
  return new Date(today > now.getTime() ? today : today + DAY_MS);
}

/** 32-bit FNV-1a: spreads even IDs that differ in one character. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash;
}
