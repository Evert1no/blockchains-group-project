import type {
  ContractReturnType,
  HardhatViemHelpers,
  PublicClient,
  WalletClient,
} from "@nomicfoundation/hardhat-viem/types";
import { getAddress, parseEther, type Address, type Hash } from "viem";

export const ROLES = [
  { index: 0, key: "admin", name: "Admin", tokens: 0 },
  { index: 1, key: "supplierA", name: "Supplier A", tokens: 100 },
  { index: 2, key: "retailerB", name: "Retailer B", tokens: 200 },
  { index: 3, key: "warehouseC", name: "Warehouse C", tokens: 200 },
  { index: 4, key: "resolver", name: "Dispute Resolver", tokens: 0 },
] as const;

export const PALLET_IDS = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n];

export const LOCAL_CHAIN_ID = 31337;

export interface Actors {
  publicClient: PublicClient;
  admin: WalletClient;
  supplierA: WalletClient;
  retailerB: WalletClient;
  warehouseC: WalletClient;
  resolver: WalletClient;
}

export interface DemoContext extends Actors {
  token: ContractReturnType<"MockToken">;
  escrow: ContractReturnType<"CircularPackEscrow">;
}

export const addressOf = (wallet: WalletClient): Address =>
  getAddress(wallet.account.address);

export async function getActors(viem: HardhatViemHelpers): Promise<Actors> {
  const publicClient = await viem.getPublicClient();
  const [admin, supplierA, retailerB, warehouseC, resolver] =
    await viem.getWalletClients();
  return { publicClient, admin, supplierA, retailerB, warehouseC, resolver };
}

export async function mined(publicClient: PublicClient, hash: Promise<Hash>) {
  const receipt = await publicClient.waitForTransactionReceipt({
    hash: await hash,
  });
  if (receipt.status !== "success") {
    throw new Error(`Transaction ${receipt.transactionHash} reverted`);
  }
  return receipt;
}

export async function deployAndSeed(
  viem: HardhatViemHelpers,
): Promise<DemoContext> {
  const actors = await getActors(viem);
  const { publicClient, supplierA, retailerB, warehouseC, resolver } = actors;

  const token = await viem.deployContract("MockToken");
  const escrow = await viem.deployContract("CircularPackEscrow", [
    token.address,
  ]);

  const organisations = [
    [supplierA, "Supplier A"],
    [retailerB, "Retailer B"],
    [warehouseC, "Warehouse C"],
  ] as const;
  for (const [wallet, name] of organisations) {
    await mined(
      publicClient,
      escrow.write.registerOrganisation([addressOf(wallet), name]),
    );
  }

  await mined(
    publicClient,
    escrow.write.grantRole([
      await escrow.read.RESOLVER_ROLE(),
      addressOf(resolver),
    ]),
  );

  for (const role of ROLES) {
    if (role.tokens > 0) {
      await mined(
        publicClient,
        token.write.mint([
          addressOf(actors[role.key]),
          parseEther(String(role.tokens)),
        ]),
      );
    }
  }

  for (const palletId of PALLET_IDS) {
    await mined(
      publicClient,
      escrow.write.registerPallet([palletId], { account: supplierA.account }),
    );
  }

  return { ...actors, token, escrow };
}

export async function attach(
  viem: HardhatViemHelpers,
  addresses: { token: Address; escrow: Address },
): Promise<DemoContext> {
  const actors = await getActors(viem);
  return {
    ...actors,
    token: await viem.getContractAt("MockToken", addresses.token),
    escrow: await viem.getContractAt("CircularPackEscrow", addresses.escrow),
  };
}
