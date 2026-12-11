import hre from "hardhat";
import type { HardhatViemHelpers } from "@nomicfoundation/hardhat-viem/types";
import { formatEther } from "viem";

import { ABI_FILE, DEPLOYMENT_FILE, writeAbiFile, writeDeployment } from "./files.js";
import { LOCAL_CHAIN_ID, ROLES, addressOf, deployAndSeed } from "./setup.js";

interface RpcProvider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export async function assertLocalChain(viem: HardhatViemHelpers, action: string) {
  const chainId = await (await viem.getPublicClient()).getChainId();
  if (chainId !== LOCAL_CHAIN_ID) {
    throw new Error(
      `Refusing to ${action} chain ${chainId}. This script only runs against the local Hardhat chain (${LOCAL_CHAIN_ID}).`,
    );
  }
}

export async function seedAndRecord(viem: HardhatViemHelpers, provider: RpcProvider) {
  const publicClient = await viem.getPublicClient();
  const ctx = await deployAndSeed(viem);
  const { token, escrow } = ctx;

  const block = await publicClient.getBlock();
  writeDeployment({
    chainId: LOCAL_CHAIN_ID,
    token: token.address,
    escrow: escrow.address,
    seededAtBlock: block.number.toString(),
    deploymentId: block.hash,
    snapshotId: String(await provider.request({ method: "evm_snapshot", params: [] })),
  });
  writeAbiFile(
    (await hre.artifacts.readArtifact("MockToken")).abi,
    (await hre.artifacts.readArtifact("CircularPackEscrow")).abi,
  );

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
