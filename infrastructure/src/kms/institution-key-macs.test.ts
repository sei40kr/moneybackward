import { expect, it } from "vitest";
import { KmsInstitutionKeyMacs } from "./institution-key-macs";
import { memoryKms } from "./memory-kms";

const kms = memoryKms();
const macs = new KmsInstitutionKeyMacs(kms, "key");

it("gives one MAC for a key every time, and another for another key", async () => {
  const mac = await macs.mac("0001234");
  expect(await macs.mac("0001234")).toBe(mac);
  expect(await macs.mac("0001235")).not.toBe(mac);
  expect(mac).not.toContain("0001234");
});

it("gives another MAC under another KMS key", async () => {
  const elsewhere = new KmsInstitutionKeyMacs(kms, "other");
  expect(await elsewhere.mac("0001234")).not.toBe(await macs.mac("0001234"));
});
