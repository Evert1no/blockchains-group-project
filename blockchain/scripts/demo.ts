import { network } from "hardhat";

import { readDeployment } from "./lib/files.js";
import { assertFreshState, runDemo } from "./lib/scenario.js";
import { LOCAL_CHAIN_ID, attach } from "./lib/setup.js";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();

async function main() {
  const chainId = await publicClient.getChainId();
  if (chainId !== LOCAL_CHAIN_ID) {
    throw new Error(
      `Refusing to run against chain ${chainId}. The demo only runs on the local Hardhat chain (${LOCAL_CHAIN_ID}).`,
    );
  }

  const deployment = readDeployment();
  if (deployment === undefined) {
    throw new Error("No deployment found. Run `npm run seed` first.");
  }
  const seedBlock = await publicClient
    .getBlock({ blockNumber: BigInt(deployment.seededAtBlock) })
    .catch(() => undefined);
  if (seedBlock?.hash !== deployment.deploymentId) {
    throw new Error(
      "The deployment file belongs to an earlier node. Run `npm run seed` against the node that is running now.",
    );
  }

  const ctx = await attach(viem, deployment);
  await assertFreshState(ctx);

  console.log("CircularPack Escrow demonstration");
  console.log(`Escrow contract: ${ctx.escrow.address}`);
  await runDemo(ctx);
}

try {
  await main();
} catch (error) {
  console.error(`\nDEMO FAILED\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
