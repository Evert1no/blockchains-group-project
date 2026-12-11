// Regenerates frontend/src/generated/abi.ts from the compiled contracts.

import hre from "hardhat";

import { ABI_FILE, writeAbiFile } from "./lib/files.js";

await hre.tasks.getTask("build").run({});

writeAbiFile(
  (await hre.artifacts.readArtifact("MockToken")).abi,
  (await hre.artifacts.readArtifact("CircularPackEscrow")).abi,
);
console.log(`Wrote ${ABI_FILE}`);
