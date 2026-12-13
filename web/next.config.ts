import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

const ports = process.env.NEXT_PUBLIC_PORTS ?? "cognito";

export default function config(phase: string): NextConfig {
  const build = phase === PHASE_PRODUCTION_BUILD;
  return {
    // Only a build exports: `next dev` under "export" refuses every ID but the exported ones.
    output: build ? "export" : undefined,
    // A build on the in-memory ports, for the e2e tests, never lands in out/, which deploy uploads.
    distDir: build && ports === "memory" ? "out-e2e" : undefined,
    // trailingSlash makes every route a folder with an index.html, which CloudFront serves.
    trailingSlash: true,
    // Inlined, so the build drops the in-memory ports and the seed when it is not "memory".
    env: { NEXT_PUBLIC_PORTS: ports },
  };
}
