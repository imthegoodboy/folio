import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";

/**
 * FolioMarket builds with Solidity 0.8.28, viaIR (HybridTx parses a protobuf
 * transaction with more live variables than the legacy pipeline's stack
 * allows), optimizer 200 runs, default EVM version (cancun).
 *
 * Tests run on the simulated network. Deployment (scripts/deploy.ts) signs
 * with viem directly: on QoreChain the deployer first opens an EVM window with
 * a hybrid-signed native message, which Hardhat cannot do, so no network here
 * holds a key.
 */
export const SOLC_SETTINGS = {
  version: "0.8.28",
  settings: { viaIR: true, optimizer: { enabled: true, runs: 200 } },
} as const;

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: SOLC_SETTINGS,
      production: SOLC_SETTINGS,
    },
  },
  networks: {
    hardhatMainnet: { type: "edr-simulated", chainType: "l1" },
  },
});
