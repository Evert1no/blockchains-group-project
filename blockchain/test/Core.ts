// Contract tests for organisations, pallets, transfers, acceptance and
// cancellation (specification Section 8, excluding the dispute scenarios).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseEventLogs, zeroAddress } from "viem";

import {
  ALL_PALLETS,
  PalletStatus,
  TransferStatus,
  setup,
  shipment,
  tokens,
} from "./helpers/setup.js";

describe("CircularPackEscrow core", async function () {
  const {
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
  } = await setup();

  const { revertWithCustomError, revertWithCustomErrorWithArgs, emitWithArgs } =
    viem.assertions;

  type Contracts = Awaited<ReturnType<typeof deployed>>;

  /**
   * A test that starts from a fixture and checks the accounting invariants
   * when it ends, so that they hold after every scenario.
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

  /** Asserts that a failing call left wallets, deposits, pallets and transfers untouched. */
  async function assertUnchanged(
    contracts: Contracts,
    action: () => Promise<void>,
  ) {
    const before = await snapshot(contracts);
    await action();
    assert.deepEqual(await snapshot(contracts), before);
  }

  // ------------------------------------------------------------ Deployment

  describe("deployment", function () {
    scenario("sets the token, constants and Admin role", deployed, async ({ token, escrow }) => {
      assert.equal(await token.read.decimals(), 18);
      assert.equal(
        (await escrow.read.token()).toLowerCase(),
        token.address.toLowerCase(),
      );
      assert.equal(await escrow.read.DEPOSIT_AMOUNT(), tokens(10));
      assert.equal(await escrow.read.totalLocked(), 0n);
      assert.equal(await escrow.read.transferCount(), 0n);
      assert.equal(
        await escrow.read.hasRole([
          await escrow.read.DEFAULT_ADMIN_ROLE(),
          addressOf(admin),
        ]),
        true,
      );
      assert.equal(
        await escrow.read.hasRole([
          await escrow.read.RESOLVER_ROLE(),
          addressOf(resolver),
        ]),
        true,
      );
    });

    scenario("mints the initial balances", deployed, async ({ token }) => {
      assert.equal(await token.read.balanceOf([A]), tokens(100));
      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await token.read.balanceOf([C]), tokens(200));
      assert.equal(await token.read.balanceOf([addressOf(admin)]), 0n);
      assert.equal(await token.read.balanceOf([addressOf(resolver)]), 0n);
    });

    scenario("lets only the deployer mint test tokens", deployed, async ({ token }) => {
      await revertWithCustomError(
        token.write.mint([A, 1n], { account: supplierA.account }),
        token,
        "OwnableUnauthorizedAccount",
      );
    });
  });

  // --------------------------------------------------------- Organisations

  describe("registerOrganisation", function () {
    scenario("Admin registers an organisation", deployed, async ({ escrow }) => {
      const newOrg = addressOf(outsider);

      await emitWithArgs(
        escrow.write.registerOrganisation([newOrg, "Carrier D"]),
        escrow,
        "OrganisationRegistered",
        [newOrg, "Carrier D"],
      );

      assert.equal(await escrow.read.isOrganisation([newOrg]), true);
      const [addrs, names] = await escrow.read.getOrganisations();
      assert.deepEqual(addrs, [A, B, C, newOrg]);
      assert.deepEqual(names, [
        "Supplier A",
        "Retailer B",
        "Warehouse C",
        "Carrier D",
      ]);
    });

    scenario("non-admin registers an organisation: rejected", deployed, async ({ escrow }) => {
      await revertWithCustomError(
        escrow.write.registerOrganisation([addressOf(outsider), "Carrier D"], {
          account: supplierA.account,
        }),
        escrow,
        "AccessControlUnauthorizedAccount",
      );
      assert.equal(await escrow.read.isOrganisation([addressOf(outsider)]), false);
    });

    scenario("registering the same organisation twice: rejected (Q3)", deployed, async ({ escrow }) => {
      await revertWithCustomErrorWithArgs(
        escrow.write.registerOrganisation([B, "Retail B Ltd"]),
        escrow,
        "OrganisationAlreadyRegistered",
        [B],
      );
      const [, names] = await escrow.read.getOrganisations();
      assert.equal(names[1], "Retailer B");
    });

    scenario("registering the zero address: rejected", deployed, async ({ escrow }) => {
      await revertWithCustomError(
        escrow.write.registerOrganisation([zeroAddress, "Nobody"]),
        escrow,
        "ZeroAddress",
      );
    });

    scenario("Admin and Resolver are not organisations", deployed, async ({ escrow }) => {
      assert.equal(await escrow.read.isOrganisation([addressOf(admin)]), false);
      assert.equal(await escrow.read.isOrganisation([addressOf(resolver)]), false);
    });
  });

  // --------------------------------------------------- Pallet registration

  describe("registerPallet", function () {
    scenario("A registers 10 pallets", deployed, async ({ escrow }) => {
      for (const palletId of ALL_PALLETS) {
        await emitWithArgs(
          escrow.write.registerPallet([palletId], { account: supplierA.account }),
          escrow,
          "PalletRegistered",
          [palletId, A],
        );
      }

      assert.deepEqual(await escrow.read.getPalletIds(), ALL_PALLETS);
      for (const palletId of ALL_PALLETS) {
        assert.deepEqual(await escrow.read.getPallet([palletId]), {
          id: palletId,
          packagingType: "EPAL 1 Euro pallet (1200 x 800 mm)",
          owner: A,
          custodian: A,
          status: PalletStatus.AtOwner,
          depositor: zeroAddress,
          depositAmount: 0n,
        });
        assert.equal(await escrow.read.activeTransferOf([palletId]), 0n);
      }
      assert.equal(await escrow.read.totalLocked(), 0n);
    });

    scenario("unregistered address registers a pallet: rejected", deployed, async ({ escrow }) => {
      await revertWithCustomErrorWithArgs(
        escrow.write.registerPallet([1n], { account: outsider.account }),
        escrow,
        "NotRegisteredOrganisation",
        [addressOf(outsider)],
      );
      await revertWithCustomError(
        escrow.write.registerPallet([1n], { account: admin.account }),
        escrow,
        "NotRegisteredOrganisation",
      );
      assert.deepEqual(await escrow.read.getPalletIds(), []);
    });

    scenario("registering the same pallet twice: rejected (Q3)", seeded, async (contracts) => {
      const { escrow } = contracts;
      await assertUnchanged(contracts, async () => {
        // Neither the owner nor another organisation can overwrite a pallet.
        await revertWithCustomErrorWithArgs(
          escrow.write.registerPallet([7n], { account: supplierA.account }),
          escrow,
          "PalletAlreadyRegistered",
          [7n],
        );
        await revertWithCustomError(
          escrow.write.registerPallet([7n], { account: retailerB.account }),
          escrow,
          "PalletAlreadyRegistered",
        );
      });
    });

    scenario("pallet ID 0: rejected (Q5)", deployed, async ({ escrow }) => {
      await revertWithCustomError(
        escrow.write.registerPallet([0n], { account: supplierA.account }),
        escrow,
        "InvalidPalletId",
      );
    });

    scenario("any other organisation can own pallets with any non-zero ID", deployed, async ({ escrow }) => {
      await escrow.write.registerPallet([4711n], { account: retailerB.account });
      const pallet = await escrow.read.getPallet([4711n]);
      assert.equal(pallet.owner, B);
      assert.equal(pallet.custodian, B);
      // This scenario gives B a pallet, so the "A owns everything" invariant
      // does not apply; check the accounting directly.
      assert.equal(await escrow.read.totalLocked(), 0n);
    }, { skipInvariants: true });
  });

  // ---------------------------------------------------- Creating transfers

  describe("createTransfer", function () {
    scenario("A initiates a transfer to B: Pending, no custody or token change", seeded, async (contracts) => {
      const { escrow } = contracts;
      const before = await snapshot(contracts);

      await emitWithArgs(
        escrow.write.createTransfer([1n, B, shipment("S1")], {
          account: supplierA.account,
        }),
        escrow,
        "TransferCreated",
        [1n, 1n, A, B, shipment("S1")],
      );

      const transfer = await escrow.read.getTransfer([1n]);
      const block = await publicClient.getBlock();
      assert.deepEqual(transfer, {
        id: 1n,
        palletId: 1n,
        sender: A,
        receiver: B,
        shipmentId: shipment("S1"),
        status: TransferStatus.Pending,
        createdAt: block.timestamp,
      });
      assert.equal(await escrow.read.transferCount(), 1n);
      assert.equal(await escrow.read.activeTransferOf([1n]), 1n);

      const after = await snapshot(contracts);
      assert.deepEqual(after.wallets, before.wallets);
      assert.deepEqual(after.locked, before.locked);
      const pallet = await escrow.read.getPallet([1n]);
      assert.equal(pallet.custodian, A, "sender is still the custodian");
      assert.equal(pallet.status, PalletStatus.InTransfer);
      assert.equal(pallet.depositAmount, 0n);
    });

    scenario("transfer to an unregistered address: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.createTransfer([1n, addressOf(outsider), shipment("S1")], {
            account: supplierA.account,
          }),
          escrow,
          "NotRegisteredOrganisation",
          [addressOf(outsider)],
        );
      });
    });

    scenario("second transfer for a pallet with a pending transfer: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      await dispatch(contracts, supplierA, retailerB, [1n], "S1");

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.createTransfer([1n, C, shipment("S2")], {
            account: supplierA.account,
          }),
          escrow,
          "PalletNotTransferable",
          [1n, PalletStatus.InTransfer],
        );
      });
      assert.equal(await escrow.read.activeTransferOf([1n]), 1n);
    });

    scenario("A creates a transfer for a pallet held by B: rejected (owner but not custodian)", seeded, async (contracts) => {
      const { escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, [1n], "S1");

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.createTransfer([1n, C, shipment("S2")], {
            account: supplierA.account,
          }),
          escrow,
          "NotCustodian",
          [1n, A],
        );
      });
    });

    scenario("a non-custodian organisation creates a transfer: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.createTransfer([1n, C, shipment("S1")], {
            account: retailerB.account,
          }),
          escrow,
          "NotCustodian",
        );
      });
    });

    scenario("transfer to oneself: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.createTransfer([1n, A, shipment("S1")], {
            account: supplierA.account,
          }),
          escrow,
          "InvalidReceiver",
          [A],
        );
      });
    });

    scenario("zero shipment ID: rejected (Q8)", seeded, async (contracts) => {
      const { escrow } = contracts;
      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.createTransfer([1n, B, shipment("")], {
            account: supplierA.account,
          }),
          escrow,
          "InvalidShipmentId",
        );
      });
    });

    scenario("unknown pallet: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      await revertWithCustomErrorWithArgs(
        escrow.write.createTransfer([99n, B, shipment("S1")], {
          account: supplierA.account,
        }),
        escrow,
        "PalletNotFound",
        [99n],
      );
    });

    scenario("pallets in one shipment are individual transfers sharing the shipment ID", seeded, async (contracts) => {
      const { escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, [1n, 2n, 3n], "S1");

      assert.deepEqual(transferIds, [1n, 2n, 3n]);
      for (const [index, transferId] of transferIds.entries()) {
        const transfer = await escrow.read.getTransfer([transferId]);
        assert.equal(transfer.palletId, BigInt(index + 1));
        assert.equal(transfer.shipmentId, shipment("S1"));
      }
    });
  });

  // ------------------------------------------------------------- Accepting

  describe("acceptTransfer", function () {
    scenario("B accepts with sufficient collateral: 10 tokens locked", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await approve(contracts, retailerB, 10);

      await emitWithArgs(
        escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
        escrow,
        "TransferAccepted",
        [transferId, 1n, B, tokens(10), zeroAddress, 0n],
      );

      assert.equal(await token.read.balanceOf([B]), tokens(190));
      assert.equal(await token.read.balanceOf([A]), tokens(100));
      assert.equal(await token.read.balanceOf([escrow.address]), tokens(10));
      assert.equal(await escrow.read.lockedBy([B]), tokens(10));
      assert.equal(await escrow.read.totalLocked(), tokens(10));
      assert.equal(await token.read.allowance([B, escrow.address]), 0n);

      const pallet = await escrow.read.getPallet([1n]);
      assert.equal(pallet.owner, A, "ownership does not change");
      assert.equal(pallet.custodian, B);
      assert.equal(pallet.status, PalletStatus.Held);
      assert.equal(pallet.depositor, B);
      assert.equal(pallet.depositAmount, tokens(10));

      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Accepted,
      );
      assert.equal(await escrow.read.activeTransferOf([1n]), 0n);
    });

    scenario("B accepts without allowance: rejected, nothing changes", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");

      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
          token,
          "ERC20InsufficientAllowance",
        );
      });

      // An allowance one base unit short is also rejected.
      await token.write.approve([escrow.address, tokens(10) - 1n], {
        account: retailerB.account,
      });
      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
          token,
          "ERC20InsufficientAllowance",
        );
      });
    });

    scenario("B accepts without sufficient balance: rejected, nothing changes", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      // B gives away all but 9 tokens, then approves the full deposit.
      await token.write.transfer([C, tokens(191)], { account: retailerB.account });
      await approve(contracts, retailerB, 10);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
          token,
          "ERC20InsufficientBalance",
        );
      });
      assert.equal((await escrow.read.getPallet([1n])).custodian, A);
    });

    scenario("C attempts to accept a transfer addressed to B: rejected, state unchanged", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      // Even with an allowance in place, C cannot take the pallet.
      await approve(contracts, warehouseC, 10);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
          escrow,
          "NotReceiver",
          [transferId, C],
        );
        await revertWithCustomError(
          escrow.write.acceptTransfers([[transferId]], { account: warehouseC.account }),
          escrow,
          "NotReceiver",
        );
      });
    });

    scenario("the sender cannot accept its own transfer", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: supplierA.account }),
          escrow,
          "NotReceiver",
        );
      });
    });

    scenario("same transfer is accepted twice: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await approve(contracts, retailerB, 20);
      await escrow.write.acceptTransfer([transferId], { account: retailerB.account });

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Accepted],
        );
      });
      assert.equal(await escrow.read.lockedBy([B]), tokens(10), "deposit taken once");
    });

    scenario("unknown transfer: rejected", seeded, async ({ escrow }) => {
      await revertWithCustomErrorWithArgs(
        escrow.write.acceptTransfer([1n], { account: retailerB.account }),
        escrow,
        "TransferNotFound",
        [1n],
      );
      await revertWithCustomError(
        escrow.write.acceptTransfer([0n], { account: retailerB.account }),
        escrow,
        "TransferNotFound",
      );
    });

    scenario("B -> C: C locks 10 and B is refunded 10 in the same transaction", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, [1n], "S1");
      const [transferId] = await dispatch(contracts, retailerB, warehouseC, [1n], "S2");
      await approve(contracts, warehouseC, 10);

      await emitWithArgs(
        escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
        escrow,
        "TransferAccepted",
        [transferId, 1n, C, tokens(10), B, tokens(10)],
      );

      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await token.read.balanceOf([C]), tokens(190));
      assert.equal(await escrow.read.lockedBy([B]), 0n);
      assert.equal(await escrow.read.lockedBy([C]), tokens(10));
      assert.equal(await escrow.read.totalLocked(), tokens(10));

      const pallet = await escrow.read.getPallet([1n]);
      assert.equal(pallet.owner, A);
      assert.equal(pallet.custodian, C);
      assert.equal(pallet.status, PalletStatus.Held);
      assert.equal(pallet.depositor, C);
    });

    scenario("C returns a pallet to A: C's deposit released, A pays nothing", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, [1n], "S1");
      await deliver(contracts, retailerB, warehouseC, [1n], "S2");
      const [transferId] = await dispatch(contracts, warehouseC, supplierA, [1n], "S3");

      // A has given the contract no allowance at all.
      assert.equal(await token.read.allowance([A, escrow.address]), 0n);
      await emitWithArgs(
        escrow.write.acceptTransfer([transferId], { account: supplierA.account }),
        escrow,
        "TransferAccepted",
        [transferId, 1n, A, 0n, C, tokens(10)],
      );

      assert.equal(await token.read.balanceOf([A]), tokens(100));
      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await token.read.balanceOf([C]), tokens(200));
      assert.equal(await escrow.read.totalLocked(), 0n);
      assert.equal(await escrow.read.lockedBy([C]), 0n);

      assert.deepEqual(await escrow.read.getPallet([1n]), {
        id: 1n,
        packagingType: "EPAL 1 Euro pallet (1200 x 800 mm)",
        owner: A,
        custodian: A,
        status: PalletStatus.AtOwner,
        depositor: zeroAddress,
        depositAmount: 0n,
      });
    });

    scenario("the general rule covers transfers outside the demo: A -> C and B -> A", seeded, async (contracts) => {
      const { token, escrow } = contracts;

      // A -> C: C deposits, nobody is refunded.
      await deliver(contracts, supplierA, warehouseC, [1n], "X1");
      assert.equal(await escrow.read.lockedBy([C]), tokens(10));
      assert.equal((await escrow.read.getPallet([1n])).custodian, C);

      // B -> A: B is refunded, A deposits nothing.
      await deliver(contracts, supplierA, retailerB, [2n], "X2");
      await deliver(contracts, retailerB, supplierA, [2n], "X3");
      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await token.read.balanceOf([A]), tokens(100));
      assert.equal((await escrow.read.getPallet([2n])).status, PalletStatus.AtOwner);
      assert.equal(await escrow.read.totalLocked(), tokens(10));
    });

    scenario("a pallet can go round the full loop repeatedly", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      for (const round of [1, 2, 3]) {
        await deliver(contracts, supplierA, retailerB, [1n], `R${round}a`);
        await deliver(contracts, retailerB, warehouseC, [1n], `R${round}b`);
        await deliver(contracts, warehouseC, supplierA, [1n], `R${round}c`);
        await assertInvariants(contracts);
      }
      assert.equal(await escrow.read.totalLocked(), 0n);
      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await token.read.balanceOf([C]), tokens(200));
      assert.equal(await escrow.read.transferCount(), 9n);
    });
  });

  // ----------------------------------------------------------------- Batch

  describe("acceptTransfers", function () {
    scenario("B accepts all 10 pallets from A in one transaction", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
      await approve(contracts, retailerB, 100);

      await escrow.write.acceptTransfers([transferIds], { account: retailerB.account });

      assert.equal(await token.read.balanceOf([B]), tokens(100));
      assert.equal(await escrow.read.lockedBy([B]), tokens(100));
      assert.equal(await escrow.read.totalLocked(), tokens(100));
      for (const palletId of ALL_PALLETS) {
        const pallet = await escrow.read.getPallet([palletId]);
        assert.equal(pallet.custodian, B);
        assert.equal(pallet.status, PalletStatus.Held);
      }
    });

    scenario("B sends 5 pallets to C, C accepts with acceptTransfers: C locks 50, B refunded 50, in one transaction", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
      const sent = [1n, 2n, 3n, 4n, 5n];
      const transferIds = await dispatch(contracts, retailerB, warehouseC, sent, "S2");
      await approve(contracts, warehouseC, 50);

      const hash = await escrow.write.acceptTransfers([transferIds], {
        account: warehouseC.account,
      });
      const receipt = await publicClient.getTransactionReceipt({ hash });

      // One transaction carried all five acceptances.
      const accepted = parseEventLogs({
        abi: escrow.abi,
        logs: receipt.logs,
        eventName: "TransferAccepted",
      });
      assert.equal(accepted.length, 5);
      for (const [index, log] of accepted.entries()) {
        assert.deepEqual(log.args, {
          transferId: transferIds[index],
          palletId: sent[index],
          receiver: C,
          depositTaken: tokens(10),
          refundedTo: B,
          refundPaid: tokens(10),
        });
      }

      assert.equal(await token.read.balanceOf([B]), tokens(150));
      assert.equal(await token.read.balanceOf([C]), tokens(150));
      assert.equal(await escrow.read.lockedBy([B]), tokens(50));
      assert.equal(await escrow.read.lockedBy([C]), tokens(50));
      assert.equal(await escrow.read.totalLocked(), tokens(100));
      for (const palletId of ALL_PALLETS) {
        const pallet = await escrow.read.getPallet([palletId]);
        assert.equal(pallet.custodian, palletId <= 5n ? C : B);
        assert.equal(pallet.depositor, palletId <= 5n ? C : B);
      }
    });

    scenario("batch containing one invalid transfer: whole batch reverts", seeded, async (contracts) => {
      const { escrow } = contracts;
      const toB = await dispatch(contracts, supplierA, retailerB, [1n, 2n, 3n], "S1");
      const [toC] = await dispatch(contracts, supplierA, warehouseC, [4n], "S9");
      await approve(contracts, retailerB, 100);

      await assertUnchanged(contracts, async () => {
        // The last transfer is addressed to C.
        await revertWithCustomError(
          escrow.write.acceptTransfers([[...toB, toC]], { account: retailerB.account }),
          escrow,
          "NotReceiver",
        );
        // The last transfer does not exist.
        await revertWithCustomError(
          escrow.write.acceptTransfers([[...toB, 99n]], { account: retailerB.account }),
          escrow,
          "TransferNotFound",
        );
      });
      for (const palletId of [1n, 2n, 3n]) {
        assert.equal((await escrow.read.getPallet([palletId])).custodian, A);
      }
    });

    scenario("batch that runs out of allowance part-way: whole batch reverts", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, [1n, 2n, 3n], "S1");
      await approve(contracts, retailerB, 20);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfers([transferIds], { account: retailerB.account }),
          token,
          "ERC20InsufficientAllowance",
        );
      });
      assert.equal(await token.read.allowance([B, escrow.address]), tokens(20));
    });

    scenario("batch containing a cancelled transfer: whole batch reverts", seeded, async (contracts) => {
      const { escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, [1n, 2n], "S1");
      await escrow.write.cancelTransfer([transferIds[1]], { account: supplierA.account });
      await approve(contracts, retailerB, 20);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfers([transferIds], { account: retailerB.account }),
          escrow,
          "TransferNotPending",
          [transferIds[1], TransferStatus.Cancelled],
        );
      });
    });

    scenario("empty batch: rejected (Q6)", seeded, async ({ escrow }) => {
      await revertWithCustomError(
        escrow.write.acceptTransfers([[]], { account: retailerB.account }),
        escrow,
        "EmptyBatch",
      );
    });

    scenario("repeated ID in a batch: whole batch reverts (Q6)", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await approve(contracts, retailerB, 20);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfers([[transferId, transferId]], {
            account: retailerB.account,
          }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Accepted],
        );
      });
    });

    scenario("partial delivery: only the received pallets are accepted", seeded, async (contracts) => {
      const { escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
      await approve(contracts, retailerB, 80);

      // B received pallets 1-8; 9 and 10 are missing.
      await escrow.write.acceptTransfers([transferIds.slice(0, 8)], {
        account: retailerB.account,
      });

      assert.equal(await escrow.read.lockedBy([B]), tokens(80));
      for (const palletId of [9n, 10n]) {
        const pallet = await escrow.read.getPallet([palletId]);
        assert.equal(pallet.custodian, A, "missing pallets stay with the sender");
        assert.equal(pallet.status, PalletStatus.InTransfer);
        assert.equal(pallet.depositAmount, 0n, "B deposited nothing for them");
      }
    });
  });

  // ------------------------------------------------------------ Cancelling

  describe("cancelTransfer", function () {
    scenario("sender cancels a pending transfer: Cancelled, no custody or token change", seeded, async (contracts) => {
      const { escrow } = contracts;
      const before = await snapshot(contracts);
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");

      await emitWithArgs(
        escrow.write.cancelTransfer([transferId], { account: supplierA.account }),
        escrow,
        "TransferCancelled",
        [transferId, 1n, A],
      );

      const after = await snapshot(contracts);
      assert.deepEqual(after.wallets, before.wallets);
      assert.deepEqual(after.locked, before.locked);
      assert.deepEqual(after.pallets, before.pallets, "pallet is back to AtOwner at A");
      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Cancelled,
      );
      assert.equal(await escrow.read.activeTransferOf([1n]), 0n);
    });

    scenario("cancelling a transfer of a held pallet returns it to Held with the deposit locked", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, [1n], "S1");
      const [transferId] = await dispatch(contracts, retailerB, warehouseC, [1n], "S2");

      await escrow.write.cancelTransfer([transferId], { account: retailerB.account });

      const pallet = await escrow.read.getPallet([1n]);
      assert.equal(pallet.custodian, B);
      assert.equal(pallet.status, PalletStatus.Held);
      assert.equal(pallet.depositor, B);
      assert.equal(pallet.depositAmount, tokens(10));
      assert.equal(await escrow.read.lockedBy([B]), tokens(10));
      assert.equal(await token.read.balanceOf([B]), tokens(190), "cancelling refunds nothing");
    });

    scenario("non-sender cancels a transfer: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");

      await assertUnchanged(contracts, async () => {
        for (const wallet of [retailerB, warehouseC, admin, resolver, outsider]) {
          await revertWithCustomErrorWithArgs(
            escrow.write.cancelTransfer([transferId], { account: wallet.account }),
            escrow,
            "NotSender",
            [transferId, addressOf(wallet)],
          );
        }
      });
    });

    scenario("cancelling an accepted or already cancelled transfer: rejected", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [accepted, cancelled] = await dispatch(contracts, supplierA, retailerB, [1n, 2n], "S1");
      await approve(contracts, retailerB, 10);
      await escrow.write.acceptTransfer([accepted], { account: retailerB.account });
      await escrow.write.cancelTransfer([cancelled], { account: supplierA.account });

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.cancelTransfer([accepted], { account: supplierA.account }),
          escrow,
          "TransferNotPending",
          [accepted, TransferStatus.Accepted],
        );
        await revertWithCustomErrorWithArgs(
          escrow.write.cancelTransfer([cancelled], { account: supplierA.account }),
          escrow,
          "TransferNotPending",
          [cancelled, TransferStatus.Cancelled],
        );
      });
    });

    scenario("a cancelled transfer cannot be accepted", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await escrow.write.cancelTransfer([transferId], { account: supplierA.account });
      await approve(contracts, retailerB, 10);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: retailerB.account }),
          escrow,
          "TransferNotPending",
        );
      });
    });

    scenario("wrong destination: the sender redirects by cancelling and creating a new transfer", seeded, async (contracts) => {
      const { escrow } = contracts;
      const [original] = await dispatch(contracts, supplierA, retailerB, [1n], "S1");
      await escrow.write.cancelTransfer([original], { account: supplierA.account });

      // The pallet physically reached C, so A redirects it there. C must deposit.
      const [redirected] = await deliver(contracts, supplierA, warehouseC, [1n], "S1b");

      assert.equal(redirected, 2n);
      assert.equal((await escrow.read.getPallet([1n])).custodian, C);
      assert.equal(await escrow.read.lockedBy([C]), tokens(10));
      assert.equal(await escrow.read.lockedBy([B]), 0n);
    });

    scenario("unknown transfer: rejected", seeded, async ({ escrow }) => {
      await revertWithCustomError(
        escrow.write.cancelTransfer([1n], { account: supplierA.account }),
        escrow,
        "TransferNotFound",
      );
    });
  });

  // ----------------------------------------------------------------- Views

  describe("views", function () {
    scenario("unknown pallet and transfer IDs revert", seeded, async ({ escrow }) => {
      await revertWithCustomErrorWithArgs(escrow.read.getPallet([99n]), escrow, "PalletNotFound", [99n]);
      await revertWithCustomError(escrow.read.getPallet([0n]), escrow, "PalletNotFound");
      await revertWithCustomErrorWithArgs(escrow.read.getTransfer([1n]), escrow, "TransferNotFound", [1n]);
      await revertWithCustomError(escrow.read.getTransfer([0n]), escrow, "TransferNotFound");
    });

    scenario("the expected contents of a shipment can be read from contract state", seeded, async (contracts) => {
      const { escrow } = contracts;
      await dispatch(contracts, supplierA, retailerB, [1n, 2n, 3n], "S1");
      await dispatch(contracts, supplierA, warehouseC, [4n], "S2");

      // What the receiver's screen does: read every transfer and filter.
      const expected: bigint[] = [];
      const count = await escrow.read.transferCount();
      for (let id = 1n; id <= count; id++) {
        const transfer = await escrow.read.getTransfer([id]);
        if (
          transfer.receiver === B &&
          transfer.sender === A &&
          transfer.shipmentId === shipment("S1") &&
          transfer.status === TransferStatus.Pending
        ) {
          expected.push(transfer.palletId);
        }
      }
      assert.deepEqual(expected, [1n, 2n, 3n]);
    });
  });

  // ------------------------------------------------------------ Accounting

  describe("accounting", function () {
    it("tokens sent directly to the contract do not disturb deposits (balance >= totalLocked)", async function () {
      const contracts = await networkHelpers.loadFixture(seeded);
      const { token, escrow } = contracts;
      await deliver(contracts, supplierA, retailerB, [1n], "S1");

      // Anyone can send tokens to the contract; they are not counted as locked.
      await token.write.transfer([escrow.address, tokens(5)], { account: warehouseC.account });
      assert.equal(await escrow.read.totalLocked(), tokens(10));
      assert.equal(await token.read.balanceOf([escrow.address]), tokens(15));

      // Refunds still pay exactly the stored deposit.
      await deliver(contracts, retailerB, supplierA, [1n], "S2");
      assert.equal(await token.read.balanceOf([B]), tokens(200));
      assert.equal(await escrow.read.totalLocked(), 0n);
      assert.equal(await token.read.balanceOf([escrow.address]), tokens(5));
    });

    scenario("totalLocked equals the contract's token balance through a mixed sequence", seeded, async (contracts) => {
      const { escrow } = contracts;

      await deliver(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
      await assertInvariants(contracts);

      await deliver(contracts, retailerB, warehouseC, [1n, 2n, 3n, 4n, 5n], "S2");
      await assertInvariants(contracts);

      const [cancelled] = await dispatch(contracts, retailerB, warehouseC, [6n], "S3");
      await assertInvariants(contracts);
      await escrow.write.cancelTransfer([cancelled], { account: retailerB.account });
      await assertInvariants(contracts);

      await deliver(contracts, warehouseC, supplierA, [1n, 2n], "S4");
      await assertInvariants(contracts);
      await deliver(contracts, retailerB, supplierA, [6n, 7n], "S5");
      await assertInvariants(contracts);

      assert.equal(await escrow.read.lockedBy([B]), tokens(30));
      assert.equal(await escrow.read.lockedBy([C]), tokens(30));
      assert.equal(await escrow.read.totalLocked(), tokens(60));
    });
  });
});
