import { defineConfig } from "vitest/config";

/** Needs Docker (NSQ) and the Encore CLI, so it is not part of `pnpm test` — see README.md. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test-e2e/**/*.spec.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
