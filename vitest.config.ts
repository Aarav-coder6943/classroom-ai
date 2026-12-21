import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * Cross-package contract tests (protocol parity, whiteboard commands,
 * lip sync, gestures). App-level UI tests belong next to their components
 * and are picked up by the same include pattern.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@classroom/shared": fileURLToPath(new URL("./packages/shared/src/index.ts", import.meta.url)),
      "@classroom/whiteboard": fileURLToPath(new URL("./packages/whiteboard/src/index.ts", import.meta.url)),
      "@classroom/avatar": fileURLToPath(new URL("./packages/avatar/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/web/src/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
