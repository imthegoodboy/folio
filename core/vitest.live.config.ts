import { defineConfig } from "vitest/config";

/**
 * Live tests against the QoreChain testnet. They spend testnet QOR from
 * FOLIO_E2E_BUYER_MNEMONIC (read from the repository's .env inside the tests,
 * never printed). Run with `pnpm --filter @folio/core test:live`.
 */
export default defineConfig({
  test: {
    include: ["test/live/*.test.ts"],
    environment: "node",
    testTimeout: 600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
