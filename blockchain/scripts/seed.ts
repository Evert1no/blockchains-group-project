// Deploys both contracts to the local node and creates the initial state of
// specification Section 9. Run from blockchain/ with the node running:
//
//   npm run seed

import hre, { network } from "hardhat";
import { formatEther } from "viem";

import {
  ABI_FILE,
  DEPLOYMENT_FILE,
  readDeployment,
  writeAbiFile,
  writeDeployment,
} from "./lib/files.js";
import { LOCAL_CHAIN_ID, ROLES, addressOf, deployAndSeed } from "./lib/setup.js";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();

async function main() {
  // Local development only: the accounts are Hardhat's publicly known keys.
  const chainId = await publicClient.getChainId();
  if (chainId !== LOCAL_CHAIN_ID) {
    throw new Error(
      `Refusing to seed chain ${chainId}. This script only runs against the local Hardhat chain (${LOCAL_CHAIN_ID}).`,
    );
  }

  // Seeding twice on one node would leave two deployments and non-initial
  // token balances, so refuse and ask for a fresh node instead.
  const previous = readDeployment();
  if (previous !== undefined) {
    const block = await publicClient
      .getBlock({ blockNumber: BigInt(previous.seededAtBlock) })
      .catch(() => undefined);
    if (block?.hash === previous.deploymentId) {
      throw new Error(
        "This node is already seeded. To start again, restart the node (`npm run node`) and run `npm run seed`.",
      );
    }
  }

  const ctx = await deployAndSeed(viem);
  const { token, escrow } = ctx;

  const block = await publicClient.getBlock();
  writeDeployment({
    chainId,
    token: token.address,
    escrow: escrow.address,
    seededAtBlock: block.number.toString(),
    deploymentId: block.hash,
  });
  writeAbiFile(
    (await hre.artifacts.readArtifact("MockToken")).abi,
    (await hre.artifacts.readArtifact("CircularPackEscrow")).abi,
  );

  console.log("Seeded the local chain.\n");
  console.log(`  MockToken           ${token.address}`);
  console.log(`  CircularPackEscrow  ${escrow.address}\n`);
  for (const role of ROLES) {
    const address = addressOf(ctx[role.key]);
    const balance = formatEther(await token.read.balanceOf([address]));
    console.log(
      `  #${role.index} ${role.name.padEnd(17)} ${address}  ${balance.padStart(3)} tokens`,
    );
  }
  const palletIds = await escrow.read.getPalletIds();
  console.log(`\n  Pallets ${palletIds[0]}-${palletIds.at(-1)} registered by Supplier A.`);
  console.log(`\nWrote ${DEPLOYMENT_FILE}`);
  console.log(`Wrote ${ABI_FILE}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
