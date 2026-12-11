import { network } from "hardhat";

import { runDemo } from "./lib/scenario.js";
import { deployAndSeed } from "./lib/setup.js";

const { viem } = await network.create();

try {
  console.log("CircularPack Escrow demonstration on a temporary in-process chain");
  await runDemo(await deployAndSeed(viem));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
