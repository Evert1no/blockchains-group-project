// Shared setup for the contract tests. This file contains no tests itself.

import assert from "node:assert/strict";

import { network } from "hardhat";
import { getAddress, parseEther, stringToHex } from "viem";

/** Mirrors the Solidity enums; the order must match the contract. */
export const PalletStatus = {
  AtOwner: 0,
  Held: 1,
  InTransfer: 2,
  Disputed: 3,
  Retired: 4,
} as const;

export const TransferStatus = {
  Pending: 0,
  Accepted: 1,
  Cancelled: 2,
  Disputed: 3,
} as const;

/** Whole test tokens to base units (18 decimals). */
export const tokens = (amount: number) => parseEther(String(amount));

/** A readable shipment label such as "S1", encoded as bytes32. */
export const shipment = (label: string) => stringToHex(label, { size: 32 });

/** Initial wallet balances from specification Section 2, in whole tokens. */
export const INITIAL_BALANCES = { A: 100, B: 200, C: 200 } as const;
export const TOTAL_SUPPLY = tokens(500);

export const ALL_PALLETS = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n];

/**
 * Creates an in-process chain and returns the accounts, two fixtures and
 * helper functions. Call once per test file.
 */
export async function setup() {
  const { viem, networkHelpers } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [admin, supplierA, retailerB, warehouseC, resolver, outsider] =
    await viem.getWalletClients();

  type Wallet = typeof admin;
  const addressOf = (wallet: Wallet) => getAddress(wallet.account.address);

  const A = addressOf(supplierA);
  const B = addressOf(retailerB);
  const C = addressOf(warehouseC);

  /**
   * Token and escrow deployed, three organisations registered, the Resolver
   * role granted and the initial balances minted. No pallets.
   */
  async function deployed() {
    const token = await viem.deployContract("MockToken");
    const escrow = await viem.deployContract("CircularPackEscrow", [
      token.address,
    ]);

    await escrow.write.registerOrganisation([A, "Supplier A"]);
    await escrow.write.registerOrganisation([B, "Retailer B"]);
    await escrow.write.registerOrganisation([C, "Warehouse C"]);
    await escrow.write.grantRole([
      await escrow.read.RESOLVER_ROLE(),
      addressOf(resolver),
    ]);

    await token.write.mint([A, tokens(INITIAL_BALANCES.A)]);
    await token.write.mint([B, tokens(INITIAL_BALANCES.B)]);
    await token.write.mint([C, tokens(INITIAL_BALANCES.C)]);

    return { token, escrow };
  }

  /** `deployed`, plus Supplier A has registered pallets 1-10. */
  async function seeded() {
    const contracts = await deployed();
    for (const palletId of ALL_PALLETS) {
      await contracts.escrow.write.registerPallet([palletId], {
        account: supplierA.account,
      });
    }
    return contracts;
  }

  type Contracts = Awaited<ReturnType<typeof deployed>>;

  /** Everything a failed transaction must leave untouched. */
  async function snapshot({ token, escrow }: Contracts) {
    const palletIds = await escrow.read.getPalletIds();
    const transferCount = await escrow.read.transferCount();
    const transfers = [];
    for (let id = 1n; id <= transferCount; id++) {
      transfers.push(await escrow.read.getTransfer([id]));
    }
    return {
      wallets: {
        A: await token.read.balanceOf([A]),
        B: await token.read.balanceOf([B]),
        C: await token.read.balanceOf([C]),
        escrow: await token.read.balanceOf([escrow.address]),
      },
      locked: {
        A: await escrow.read.lockedBy([A]),
        B: await escrow.read.lockedBy([B]),
        C: await escrow.read.lockedBy([C]),
        total: await escrow.read.totalLocked(),
      },
      pallets: await Promise.all(
        palletIds.map((id) => escrow.read.getPallet([id])),
      ),
      transfers,
    };
  }

  /**
   * The accounting invariants. With no direct token sends to the contract,
   * its balance must equal `totalLocked` exactly.
   */
  async function assertInvariants(contracts: Contracts) {
    const state = await snapshot(contracts);

    assert.equal(
      state.wallets.escrow,
      state.locked.total,
      "escrow token balance must equal totalLocked",
    );
    assert.equal(
      state.locked.A + state.locked.B + state.locked.C,
      state.locked.total,
      "sum of lockedBy must equal totalLocked",
    );
    assert.equal(
      state.pallets.reduce((sum, pallet) => sum + pallet.depositAmount, 0n),
      state.locked.total,
      "sum of pallet deposits must equal totalLocked",
    );
    assert.equal(
      state.wallets.A + state.wallets.B + state.wallets.C + state.wallets.escrow,
      TOTAL_SUPPLY,
      "wallets plus escrow must hold the whole supply",
    );
    for (const pallet of state.pallets) {
      assert.equal(pallet.owner, A, `pallet ${pallet.id}: owner never changes`);
      assert.equal(
        pallet.depositAmount > 0n,
        pallet.depositor !== "0x0000000000000000000000000000000000000000",
        `pallet ${pallet.id}: depositor and amount must be set together`,
      );
    }
  }

  /** Creates one transfer per pallet and returns the transfer IDs. */
  async function dispatch(
    { escrow }: Contracts,
    from: Wallet,
    to: Wallet,
    palletIds: bigint[],
    label: string,
  ) {
    const transferIds: bigint[] = [];
    for (const palletId of palletIds) {
      await escrow.write.createTransfer(
        [palletId, addressOf(to), shipment(label)],
        { account: from.account },
      );
      transferIds.push(await escrow.read.transferCount());
    }
    return transferIds;
  }

  async function approve(
    { token, escrow }: Contracts,
    wallet: Wallet,
    amount: number,
  ) {
    await token.write.approve([escrow.address, tokens(amount)], {
      account: wallet.account,
    });
  }

  /**
   * Dispatches pallets and has the receiver accept them all in one batch,
   * approving exactly the deposit needed.
   */
  async function deliver(
    contracts: Contracts,
    from: Wallet,
    to: Wallet,
    palletIds: bigint[],
    label: string,
  ) {
    const transferIds = await dispatch(contracts, from, to, palletIds, label);
    if (addressOf(to) !== A) {
      await approve(contracts, to, 10 * palletIds.length);
    }
    await contracts.escrow.write.acceptTransfers([transferIds], {
      account: to.account,
    });
    return transferIds;
  }

  return {
    viem,
    networkHelpers,
    publicClient,
    admin,
    supplierA,
    retailerB,
    warehouseC,
    resolver,
    outsider,
    A,
    B,
    C,
    addressOf,
    deployed,
    seeded,
    snapshot,
    assertInvariants,
    dispatch,
    approve,
    deliver,
  };
}
