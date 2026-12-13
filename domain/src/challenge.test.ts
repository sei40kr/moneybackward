import { expect, it } from "vitest";
import { challengeAnswer, showsImage, takesAnswer } from "./index";

it("keeps an answer as typed, letter case included, without the spaces around it", () => {
  expect(challengeAnswer(" aB3x ")).toEqual({
    ok: true,
    value: { kind: "answered", text: "aB3x" },
  });
});

it.each([
  ["a blank answer", " ", "answerMissing"],
  ["one longer than 64 characters", "あ".repeat(65), "answerTooLong"],
])("refuses %s", (_, text, error) => {
  expect(challengeAnswer(text)).toEqual({ ok: false, error });
});

it("takes an answer of exactly 64 characters", () => {
  expect(challengeAnswer("あ".repeat(64)).ok).toBe(true);
});

it.each([
  [
    { kind: "oneTimePassword" } as const,
    { kind: "answered", text: "1" } as const,
    true,
  ],
  [{ kind: "captcha" } as const, { kind: "approved" } as const, false],
  [
    { kind: "approval", qrCode: true } as const,
    { kind: "approved" } as const,
    true,
  ],
  [
    { kind: "approval", qrCode: false } as const,
    { kind: "answered", text: "1" } as const,
    false,
  ],
  [
    { kind: "approval", qrCode: false } as const,
    { kind: "skipped" } as const,
    true,
  ],
  [{ kind: "captcha" } as const, { kind: "skipped" } as const, true],
  [
    { kind: "question", hint: "カード裏面のセキュリティコード" } as const,
    { kind: "answered", text: "123" } as const,
    true,
  ],
  [
    { kind: "question", hint: "カード裏面のセキュリティコード" } as const,
    { kind: "approved" } as const,
    false,
  ],
])("a %o Challenge takes %o: %s", (prompt, answer, taken) => {
  expect(takesAnswer({ hint: undefined, ...prompt }, answer)).toBe(taken);
});

it.each([
  [{ kind: "oneTimePassword" } as const, false],
  [{ kind: "captcha" } as const, true],
  [{ kind: "approval", qrCode: true } as const, true],
  [{ kind: "approval", qrCode: false } as const, false],
  [
    { kind: "question", hint: "カード裏面のセキュリティコード" } as const,
    false,
  ],
])("a %o Challenge shows an image: %s", (prompt, shown) => {
  expect(showsImage({ hint: undefined, ...prompt })).toBe(shown);
});
