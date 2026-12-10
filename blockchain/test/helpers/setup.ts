// Shared setup for the contract tests. This file contains no tests itself.

import assert from "node:assert/strict";
import { it } from "node:test";

import { network } from "hardhat";
import { getAddress, parseEther, stringToHex, zeroAddress } from "viem";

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

export const DisputeReason = { Missing: 0, Damaged: 1 } as const;
export const DisputeStatus = { Open: 0, Resolved: 1 } as const;
export const Outcome = {
  ReturnToSender: 0,
  Reopen: 1,
  ForfeitToOwner: 2,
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
    const disputeCount = await escrow.read.disputeCount();
    const disputes = [];
    for (let id = 1n; id <= disputeCount; id++) {
      disputes.push(await escrow.read.getDispute([id]));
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
      activeTransfers: await Promise.all(
        palletIds.map((id) => escrow.read.activeTransferOf([id])),
      ),
      transfers,
      disputes,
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
    for (const [index, pallet] of state.pallets.entries()) {
      const label = `pallet ${pallet.id}`;
      assert.equal(pallet.owner, A, `${label}: owner never changes`);
      assert.equal(
        pallet.depositAmount > 0n,
        pallet.depositor !== zeroAddress,
        `${label}: depositor and amount must be set together`,
      );

      // A deposit is locked exactly when a non-owner is the custodian, and
      // the custodian is always the depositor.
      if (pallet.custodian === pallet.owner) {
        assert.equal(pallet.depositAmount, 0n, `${label}: owner never has a deposit locked`);
      } else {
        assert.equal(pallet.depositor, pallet.custodian, `${label}: custodian is the depositor`);
        assert.ok(pallet.depositAmount > 0n, `${label}: non-owner custodian has a deposit`);
      }

      // Pallet status, active transfer and transfer status must agree.
      const activeId = state.activeTransfers[index];
      const active = activeId === 0n ? undefined : state.transfers[Number(activeId) - 1];
      switch (pallet.status) {
        case PalletStatus.AtOwner:
          assert.equal(pallet.custodian, pallet.owner, `${label}: AtOwner means the owner holds it`);
          assert.equal(active, undefined, `${label}: AtOwner has no active transfer`);
          break;
        case PalletStatus.Held:
          assert.notEqual(pallet.custodian, pallet.owner, `${label}: Held means a non-owner holds it`);
          assert.equal(active, undefined, `${label}: Held has no active transfer`);
          break;
        case PalletStatus.InTransfer:
          assert.equal(active?.status, TransferStatus.Pending, `${label}: InTransfer has a Pending transfer`);
          assert.equal(active?.sender, pallet.custodian, `${label}: the sender is still the custodian`);
          break;
        case PalletStatus.Disputed:
          assert.equal(active?.status, TransferStatus.Disputed, `${label}: Disputed has a Disputed transfer`);
          assert.equal(active?.sender, pallet.custodian, `${label}: the sender is still the custodian`);
          break;
        case PalletStatus.Retired:
          assert.equal(pallet.custodian, pallet.owner, `${label}: Retired is with the owner`);
          assert.equal(pallet.depositAmount, 0n, `${label}: Retired has no deposit`);
          assert.equal(active, undefined, `${label}: Retired has no active transfer`);
          break;
        default:
          assert.fail(`${label}: unknown status ${pallet.status}`);
      }
    }

    // Every Disputed transfer has exactly one Open dispute, its latest one.
    for (const transfer of state.transfers) {
      const open = state.disputes.filter(
        (dispute) =>
          dispute.transferId === transfer.id && dispute.status === DisputeStatus.Open,
      );
      assert.equal(
        open.length,
        transfer.status === TransferStatus.Disputed ? 1 : 0,
        `transfer ${transfer.id}: open disputes must match its status`,
      );
    }
  }

  /** Asserts that a failing call left wallets, deposits, pallets, transfers and disputes untouched. */
  async function assertUnchanged(
    contracts: Contracts,
    action: () => Promise<void>,
  ) {
    const before = await snapshot(contracts);
    await action();
    assert.deepEqual(await snapshot(contracts), before);
  }

  /**
   * Defines a test that starts from a fixture and checks the invariants when
   * it ends, so that they hold after every scenario.
   */
  function scenario(
    name: string,
    fixture: () => Promise<Contracts>,
    body: (contracts: Contracts) => Promise<void>,
    options: { skipInvariants?: boolean } = {},
  ) {
    it(name, async function () {
      const contracts = await networkHelpers.loadFixture(fixture);
      await body(contracts);
      if (!options.skipInvariants) {
        await assertInvariants(contracts);
      }
    });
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
    assertUnchanged,
    scenario,
    dispatch,
    approve,
    deliver,
  };
}
