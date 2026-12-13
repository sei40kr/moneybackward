import { resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");

// The entry of every NodejsFunction in this directory. The stack tests skip bundling, so a module
// that cannot bundle, such as Playwright pulled in through a barrel, shows only at deploy.
const ENTRIES = [
  "user-api/src/handlers.ts",
  "user-api/src/screen-api-handler.ts",
  "user-api/src/connection-deletion-handler.ts",
  "user-api/src/deletion-gave-up-handler.ts",
  "deploy/lib/vapid-keys-handler.ts",
];

it.each(ENTRIES)(
  "%s bundles as NodejsFunction bundles it, without Playwright",
  async (entry) => {
    const { metafile } = await build({
      entryPoints: [`${root}/${entry}`],
      bundle: true,
      platform: "node",
      target: "node24",
      format: "cjs",
      write: false,
      metafile: true,
      logLevel: "silent",
    });
    expect(
      Object.keys(metafile.inputs).filter((path) =>
        path.includes("playwright"),
      ),
    ).toEqual([]);
  },
  60_000,
);
