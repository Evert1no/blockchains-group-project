// Measures the gas used by each operation, on a temporary in-process chain.

import { network } from "hardhat";
import { getAddress, parseEther, stringToHex, zeroHash, type Hash } from "viem";

import { runDemo } from "./lib/scenario.js";
import { deployAndSeed } from "./lib/setup.js";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const [, supplierA, retailerB, warehouseC, resolver] = await viem.getWalletClients();
const A = getAddress(supplierA.account.address);
const B = getAddress(retailerB.account.address);
const C = getAddress(warehouseC.account.address);
const label = stringToHex("S", { size: 32 });

const rows: [operation: string, gas: bigint, note: string][] = [];
const format = (gas: bigint) => gas.toLocaleString("en-US");

async function gasOf(hash: Promise<Hash> | Hash): Promise<bigint> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: await hash });
  if (receipt.status !== "success") throw new Error("measured transaction reverted");
  return receipt.gasUsed;
}

async function measure(operation: string, note: string, hash: Promise<Hash>) {
  rows.push([operation, await gasOf(hash), note]);
}

// ------------------------------------------------------------- Deployment

const tokenDeployment = await viem.sendDeploymentTransaction("MockToken");
const token = tokenDeployment.contract;
rows.push(["Deploy MockToken", await gasOf(tokenDeployment.deploymentTransaction.hash), "once"]);

const escrowDeployment = await viem.sendDeploymentTransaction("CircularPackEscrow", [token.address]);
const escrow = escrowDeployment.contract;
rows.push(["Deploy CircularPackEscrow", await gasOf(escrowDeployment.deploymentTransaction.hash), "once"]);

// ------------------------------------------------------------------ Setup

await measure("registerOrganisation", "per organisation", escrow.write.registerOrganisation([A, "Supplier A"]));
await escrow.write.registerOrganisation([B, "Retailer B"]);
await escrow.write.registerOrganisation([C, "Warehouse C"]);
await measure(
  "grantRole (Resolver)",
  "once",
  escrow.write.grantRole([await escrow.read.RESOLVER_ROLE(), resolver.account.address]),
);
await token.write.mint([B, parseEther("500")]);
await token.write.mint([C, parseEther("500")]);

await measure("registerPallet", "first pallet", escrow.write.registerPallet([1n], { account: supplierA.account }));
await measure("registerPallet", "each further pallet", escrow.write.registerPallet([2n], { account: supplierA.account }));
for (let id = 3n; id <= 30n; id++) {
  await escrow.write.registerPallet([id], { account: supplierA.account });
}

// ---------------------------------------------------------------- Helpers

async function dispatch(from: typeof supplierA, to: `0x${string}`, palletIds: bigint[]) {
  const ids: bigint[] = [];
  for (const palletId of palletIds) {
    await escrow.write.createTransfer([palletId, to, label], { account: from.account });
    ids.push(await escrow.read.transferCount());
  }
  return ids;
}
const range = (from: bigint, to: bigint) =>
  Array.from({ length: Number(to - from + 1n) }, (_, i) => from + BigInt(i));

// --------------------------------------------------------------- Transfers

await measure(
  "approve (token)",
  "before the first deposit",
  token.write.approve([escrow.address, parseEther("500")], { account: retailerB.account }),
);
await token.write.approve([escrow.address, parseEther("500")], { account: warehouseC.account });

await measure(
  "createTransfer",
  "per pallet",
  escrow.write.createTransfer([1n, B, label], { account: supplierA.account }),
);
const t1 = await escrow.read.transferCount();
await measure(
  "acceptTransfer, owner to non-owner",
  "deposit taken, receiver's first deposit",
  escrow.write.acceptTransfer([t1], { account: retailerB.account }),
);

const [t2] = await dispatch(supplierA, B, [2n]);
await measure(
  "acceptTransfer, owner to non-owner",
  "deposit taken, receiver already has deposits",
  escrow.write.acceptTransfer([t2], { account: retailerB.account }),
);

const [t3] = await dispatch(retailerB, C, [1n]);
await measure(
  "acceptTransfer, non-owner to non-owner",
  "deposit taken and previous deposit refunded",
  escrow.write.acceptTransfer([t3], { account: warehouseC.account }),
);

const [t4] = await dispatch(warehouseC, A, [1n]);
await measure(
  "acceptTransfer, back to the owner",
  "previous deposit refunded, no deposit taken",
  escrow.write.acceptTransfer([t4], { account: supplierA.account }),
);

const [t5] = await dispatch(supplierA, B, [3n]);
await measure("cancelTransfer", "per transfer", escrow.write.cancelTransfer([t5], { account: supplierA.account }));

// ----------------------------------------------------------------- Batches

for (const [size, first] of [[1n, 4n], [5n, 5n], [10n, 10n]] as const) {
  const ids = await dispatch(supplierA, B, range(first, first + size - 1n));
  const gas = await gasOf(escrow.write.acceptTransfers([ids], { account: retailerB.account }));
  rows.push([
    `acceptTransfers, batch of ${size}`,
    gas,
    `owner to non-owner; ${format(gas / size)} per pallet`,
  ]);
}
{
  const ids = await dispatch(retailerB, C, range(10n, 19n));
  const gas = await gasOf(escrow.write.acceptTransfers([ids], { account: warehouseC.account }));
  rows.push([
    "acceptTransfers, batch of 10",
    gas,
    `non-owner to non-owner, with refunds; ${format(gas / 10n)} per pallet`,
  ]);
}

// ---------------------------------------------------------------- Disputes

// B holds pallets 2 and 4-9 with deposits. Four are sent to C and disputed.
const disputed = await dispatch(retailerB, C, [2n, 4n, 5n, 6n]);
await measure(
  "openDispute",
  "first dispute",
  escrow.write.openDispute([disputed[0], 1, zeroHash], { account: warehouseC.account }),
);
for (const transferId of disputed.slice(1)) {
  await escrow.write.openDispute([transferId, 0, zeroHash], { account: warehouseC.account });
}
await measure(
  "resolveDispute, ReturnToSender",
  "no tokens move",
  escrow.write.resolveDispute([1n, 0, 0n], { account: resolver.account }),
);
await measure(
  "resolveDispute, Reopen",
  "no tokens move",
  escrow.write.resolveDispute([2n, 1, 0n], { account: resolver.account }),
);
await measure(
  "resolveDispute, ForfeitToOwner (full)",
  "whole deposit to the owner",
  escrow.write.resolveDispute([3n, 2, parseEther("10")], { account: resolver.account }),
);
await measure(
  "resolveDispute, ForfeitToOwner (partial)",
  "4 to the owner, 6 refunded",
  escrow.write.resolveDispute([4n, 2, parseEther("4")], { account: resolver.account }),
);

// ----------------------------------------------- The whole demonstration

// On a fresh in-process chain: every transaction of the demonstration.
const demoNetwork = await network.create();
const demoClient = await demoNetwork.viem.getPublicClient();
const demoContext = await deployAndSeed(demoNetwork.viem);
const firstDemoBlock = (await demoClient.getBlockNumber()) + 1n;
await runDemo(demoContext, () => {});
const lastDemoBlock = await demoClient.getBlockNumber();
let demoGas = 0n;
let demoTransactions = 0;
for (let number = firstDemoBlock; number <= lastDemoBlock; number++) {
  const block = await demoClient.getBlock({ blockNumber: number });
  demoGas += block.gasUsed;
  demoTransactions += block.transactions.length;
}

// ------------------------------------------------------------------ Output

const table = [
  "| Operation | Gas used | Notes |",
  "|---|---:|---|",
  ...rows.map(([operation, gas, note]) => `| ${operation} | ${format(gas)} | ${note} |`),
  `| Whole demonstration, five steps | ${format(demoGas)} | ${demoTransactions} transactions |`,
].join("\n");

console.log(table);
