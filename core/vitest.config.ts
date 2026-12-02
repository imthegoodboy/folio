import { defineConfig } from "vitest/config";

/** Unit tests: no network, no secrets. */
export default defineConfig({
  test: {
    include: ["test/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
