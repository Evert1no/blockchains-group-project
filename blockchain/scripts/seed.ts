import { network } from "hardhat";

import { readDeployment } from "./lib/files.js";
import { assertLocalChain, seedAndRecord } from "./lib/seeding.js";

const { viem, provider } = await network.create();
const publicClient = await viem.getPublicClient();

async function main() {
  await assertLocalChain(viem, "seed");

  const previous = readDeployment();
  if (previous !== undefined) {
    const block = await publicClient
      .getBlock({ blockNumber: BigInt(previous.seededAtBlock) })
      .catch(() => undefined);
    if (block?.hash === previous.deploymentId) {
      throw new Error(
        "This node is already seeded. To return it to the initial state, run `npm run reset`.",
      );
    }
  }

  console.log("Seeding the local chain.\n");
  await seedAndRecord(viem, provider);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
