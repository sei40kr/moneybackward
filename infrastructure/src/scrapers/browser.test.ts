import { expect, it } from "vitest";
import { probeBrowser, refusalIn } from "./browser";
import { fakeSite } from "./fake-site";

it("opens a blank page and closes the browser", async () => {
  expect(await probeBrowser(fakeSite(() => undefined))).toEqual({
    opened: true,
  });
}, 60_000);

it.each([
  "IDまたはパスワードが一致しません。",
  "・入力されたVpassID又はパスワードが正しくない",
  "代表口座番号（店番＋口座番号）、またはログインパスワードが誤っています。再度ご確認のうえご入力ください。(BEEB7012)",
  "(BEEB0017)契約者ID、またはログインパスワードが正しくありません。入力内容をご確認ください。",
])("reads %s, as an Institution words it, as rejected Credentials", (line) => {
  expect(refusalIn([line])).toBe("credentialsRejected");
});

it("does not read a warning about mistyping as a refusal", () => {
  expect(
    refusalIn(["パスワードを誤って入力するとご利用いただけなくなります。"]),
  ).toBeUndefined();
});
