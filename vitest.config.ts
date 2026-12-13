import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only workspace sources; anything else (.direnv's nixpkgs checkout, build output) is not ours.
    include: ["*/src/**/*.test.{ts,tsx}", "deploy/lib/**/*.test.ts"],
    globalSetup: ["./vitest.dynamodb-local.ts"],
  },
});
