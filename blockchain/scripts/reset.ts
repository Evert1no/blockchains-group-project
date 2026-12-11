import { network } from "hardhat";

import { readDeployment } from "./lib/files.js";
import { assertFreshState } from "./lib/scenario.js";
import { assertLocalChain, seedAndRecord } from "./lib/seeding.js";
import { attach } from "./lib/setup.js";

const { viem, provider } = await network.create();

async function main() {
  await assertLocalChain(viem, "reset");

  console.log("Deploying fresh contracts and seeding them.\n");
  await seedAndRecord(viem, provider);

  const deployment = readDeployment();
  if (deployment === undefined) throw new Error("The deployment file was not written.");
  await assertFreshState(await attach(viem, deployment));
  console.log("\nThe demonstration is back in its initial state, on new contracts.");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
