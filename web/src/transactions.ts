import type { Period, Revision, Transaction, TransactionStatus } from "./ports";

const JAPAN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The day `at` falls on in Japan, as `YYYY-MM-DD`: the calendar usage dates are on. */
export const jstDay = (at: Date) => JAPAN.format(at);

/** A month on the Japanese calendar, as `YYYY-MM`. */
export const currentMonth = (now: Date) => jstDay(now).slice(0, 7);

/** `text` if it is a `YYYY-MM` month, else null. */
export const parseMonth = (text: string | null) =>
  text && /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : null;

const yearMonth = (month: string) =>
  month.split("-").map(Number) as [number, number];

export function shiftMonth(month: string, by: number): string {
  const [year, m] = yearMonth(month);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Every day of the month. */
export function monthPeriod(month: string): Period {
  const [year, m] = yearMonth(month);
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, "0")}`,
  };
}

/** 2026年12月 */
export function monthLabel(month: string): string {
  const [year, m] = yearMonth(month);
  return `${year}年${m}月`;
}

/** Grouped by thousands, spending with a minus sign (U+2212): −3,480, 285,000. */
export const yen = (amount: number) =>
  amount.toLocaleString("ja-JP").replace("-", "−");

/** 個人用カード 11月請求分: the Statement an Offset pays, by the card's name and billing month. */
export const statementLabel = (card: string, month: string) =>
  `${card} ${Number(month.slice(5))}月請求分`;

/** 12/06, from 2026-12-06. */
export const shortDay = (day: string) => `${day.slice(5, 7)}/${day.slice(8)}`;

const pad = (n: number) => String(n).padStart(2, "0");

/** 2026/12/10 06:05 in Japan, like the dates: Japan keeps no daylight saving time. */
export function jstStamp(at: Date): string {
  const t = new Date(at.getTime() + 9 * 60 * 60_000);
  return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

/** 12/10 06:05 in Japan. */
export const shortStamp = (at: Date) => jstStamp(at).slice(5);

/** 01JF4C…T9WD: enough of an ID to tell it apart on screen. */
export const shortId = (id: string) =>
  id.length > 11 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;

/** A status badge: its label, and its background and text colors. */
export const STATUS: Record<
  TransactionStatus["kind"],
  { label: string; palette: "blue" | "gray" | "red" }
> = {
  pending: { label: "速報", palette: "blue" },
  posted: { label: "確定", palette: "gray" },
  cancelled: { label: "取消", palette: "red" },
};

/** What a Revision can change, as 変更履歴 names and shows it. */
const FIELDS: readonly { label: string; show: (r: Revision) => string }[] = [
  { label: "加盟店名", show: (r) => r.description },
  { label: "金額", show: (r) => yen(r.amount) },
  { label: "利用日", show: (r) => r.usedOn },
];

export type HistoryEntry = {
  /** 版N: the first Revision is 1. */
  version: number;
  title: string;
  /** Each field it changed: 「before」→「after」. */
  changes: string[];
  recordedAt: Date;
};

/** 変更履歴: each Revision, newest first, with what it changed from the one before. */
export function history({ revisions }: Transaction): HistoryEntry[] {
  return revisions.map((revision, i) => {
    const version = revisions.length - i;
    const { recordedAt } = revision;
    const before = revisions[i + 1];
    if (!before) {
      return { version, title: "最初の取得", changes: [], recordedAt };
    }
    // Never empty: the domain's revise adds a Revision only when the contents differ.
    const changed = FIELDS.filter((f) => f.show(revision) !== f.show(before));
    return {
      version,
      title: `${changed.map((f) => f.label).join("・")}を更新`,
      changes: changed.map(
        (f) => `「${f.show(before)}」→「${f.show(revision)}」`,
      ),
      recordedAt,
    };
  });
}
