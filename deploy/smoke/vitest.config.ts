import { defineConfig } from "vitest/config";

// Outside */src/, so the root `bun run test` never collects these; `bun run smoke` does.
export default defineConfig({
  test: {
    include: ["**/*.smoke.ts"],
    root: import.meta.dirname,
    globalSetup: ["./teardown.ts"],
    // They share one User, and a reset signs it out everywhere.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
