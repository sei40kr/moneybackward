import { readdir, readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

/** The export this run built and serves. */
const root = new URL("../out-e2e/", import.meta.url);

test("any IDs reach every page and RSC payload the export builds for the IDs _", async ({
  request,
}) => {
  const exported = (await readdir(root, { recursive: true })).filter(
    (file) => file.split("/").includes("_") && /\.(html|txt)$/.test(file),
  );
  expect(exported.length).toBeGreaterThan(0);
  for (const file of exported) {
    const path = `/${file}`
      .replaceAll("/_/", "/01M8QEDC00W2KS0VGJ3SB66W3S/")
      .replace(/index\.html$/, "");
    const served = await request.get(path);
    expect(served.status(), path).toBe(200);
    expect(await served.body(), path).toEqual(
      await readFile(new URL(file, root)),
    );
  }
});

test("serves nothing outside the export", async ({ request }) => {
  expect((await request.get("/..%2F..%2Fpackage.json")).status()).toBe(404);
  expect((await request.get("/%E0%A4%A/")).status()).toBe(400);
});
