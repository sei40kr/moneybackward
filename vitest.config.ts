import { defineConfig } from "vitest/config";

export default defineConfig({
  // Only workspace sources; anything else (.direnv's nixpkgs checkout, build output) is not ours.
  test: { include: ["*/src/**/*.test.{ts,tsx}"] },
});
