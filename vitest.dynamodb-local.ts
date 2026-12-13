import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

// infrastructure/src/dynamodb/local.ts declares the same, for the tests that inject it.
declare module "vitest" {
  export interface ProvidedContext {
    dynamodbEndpoint: string;
  }
}

/** Starts DynamoDB Local (from the Nix devshell) for the repository tests, and stops it after. */
export default async function setup(project: TestProject) {
  const port = await freePort();
  // It writes a metadata file into its working directory even when in memory.
  const cwd = mkdtempSync(join(tmpdir(), "dynamodb-local-"));
  const server: ChildProcess = spawn(
    "dynamodb-local",
    ["-inMemory", "-port", String(port)],
    { cwd, stdio: "ignore" },
  );
  const exited = new Promise<never>((_, reject) => {
    server.once("error", reject);
    server.once("exit", (code) =>
      reject(new Error(`dynamodb-local exited with ${code}`)),
    );
  });
  const endpoint = `http://127.0.0.1:${port}`;
  await Promise.race([exited, untilUp(endpoint)]);
  project.provide("dynamodbEndpoint", endpoint);
  return () => {
    server.kill();
    rmSync(cwd, { recursive: true, force: true });
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no port")),
      );
    });
  });
}

async function untilUp(endpoint: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (
      await fetch(endpoint).then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`DynamoDB Local did not start at ${endpoint}`);
}
