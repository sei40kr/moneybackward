import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { defineConfig, devices } from "@playwright/test";

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer()
      .on("error", fail)
      .listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => done(port));
      });
  });

// Every worker loads this file again; set on the environment, the port is the one the runner chose.
process.env.E2E_PORT ??= String(await freePort());
const PORT = process.env.E2E_PORT;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  // Each worker runs a Chromium; more than two exhaust memory alongside the dev tools and agents.
  workers: process.env.CI ? undefined : 2,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "pc", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  // The export a deploy uploads, built on the in-memory ports and seed that `bun run dev` serves,
  // and served through the same viewer request function as CloudFront. Built afresh on every run,
  // so a server left from another run or worktree is never tested in its place.
  webServer: {
    command: "NEXT_PUBLIC_PORTS=memory bun run build && bun e2e/serve.ts",
    env: { PORT },
    url: `http://127.0.0.1:${PORT}/login/`,
    timeout: 300_000,
    reuseExistingServer: false,
  },
});
