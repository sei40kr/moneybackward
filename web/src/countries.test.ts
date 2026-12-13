import { describe, expect, it } from "vitest";
import { countryName } from "./countries";

describe("countryName", () => {
  it("puts an ISO code in Japanese and leaves a name as it is", () => {
    expect(countryName("JP")).toBe("日本");
    expect(countryName("US")).toBe("アメリカ合衆国");
    expect(countryName("Japan")).toBe("Japan");
  });
});
