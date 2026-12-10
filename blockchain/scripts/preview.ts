// The same demonstration as demo.ts, on a temporary in-process chain. It
// needs no running node and leaves nothing behind. Run from blockchain/:
//
//   npx hardhat run scripts/preview.ts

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
