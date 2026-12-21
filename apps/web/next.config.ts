import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
// Workspace root (lockfile + hoisted node_modules) — two levels above apps/web.
const workspaceRoot = path.resolve(here, "..", "..");

const nextConfig: NextConfig = {
  // Workspace packages are consumed as TypeScript sources; no prebuild step needed.
  transpilePackages: ["@classroom/shared", "@classroom/avatar", "@classroom/whiteboard"],
  typescript: {
    // Type checking runs as a separate `npm run typecheck` step in CI.
    ignoreBuildErrors: false,
  },
  turbopack: {
    root: workspaceRoot,
  },
};

export default nextConfig;
