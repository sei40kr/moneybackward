import { describe, expect, it } from "vitest";
import { calendarDate, yen } from "./index";

describe("Yen", () => {
  it("accepts whole yen of either sign", () => {
    expect(yen(-84230)).toEqual({ ok: true, value: -84230 });
  });

  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])(
    "rejects %s",
    (amount) => {
      expect(yen(amount)).toEqual({ ok: false, error: "notSafeInteger" });
    },
  );
});

describe("CalendarDate", () => {
  it.each(["2026-02-28", "2028-02-29"])("accepts %s", (text) => {
    expect(calendarDate(text)).toEqual({ ok: true, value: text });
  });

  it.each(["2026-02-29", "2026/12/06", "2026-12-6"])("rejects %s", (text) => {
    expect(calendarDate(text)).toEqual({ ok: false, error: "invalidDate" });
  });
});
