// Contract tests for disputes: missing and damaged pallets and the three
// resolution outcomes (specification Sections 3.8, 3.9 and 8).

import assert from "node:assert/strict";
import { describe } from "node:test";

import { keccak256, toHex, zeroAddress, zeroHash } from "viem";

import {
  ALL_PALLETS,
  DisputeReason,
  DisputeStatus,
  Outcome,
  PalletStatus,
  TransferStatus,
  setup,
  shipment,
  tokens,
} from "./helpers/setup.js";

describe("CircularPackEscrow disputes", async function () {
  const {
    viem,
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
    seeded,
    snapshot,
    assertInvariants,
    assertUnchanged,
    scenario,
    dispatch,
    approve,
    deliver,
  } = await setup();

  const { revertWithCustomError, revertWithCustomErrorWithArgs, emitWithArgs } =
    viem.assertions;

  type Contracts = Awaited<ReturnType<typeof seeded>>;

  const EVIDENCE = keccak256(toHex("photo of pallet 7: two broken deck boards"));

  /** Fixture: B holds all 10 pallets and has 100 tokens locked (demo Step 1). */
  async function allAtB() {
    const contracts = await seeded();
    await deliver(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
    return contracts;
  }

  /**
   * B sends pallet 7 to C and C opens a dispute. B has 10 tokens locked on
   * the pallet. Requires the `allAtB` fixture.
   */
  async function disputeFromBToC(
    contracts: Contracts,
    reason: number = DisputeReason.Damaged,
  ) {
    const [transferId] = await dispatch(contracts, retailerB, warehouseC, [7n], "S3");
    await contracts.escrow.write.openDispute([transferId, reason, EVIDENCE], {
      account: warehouseC.account,
    });
    return { transferId, disputeId: await contracts.escrow.read.disputeCount() };
  }

  /**
   * A (the owner) sends pallet 3 to B and B opens a Missing dispute. No
   * deposit is locked on the pallet. Requires the `seeded` fixture.
   */
  async function disputeFromAToB(contracts: Contracts) {
    const [transferId] = await dispatch(contracts, supplierA, retailerB, [3n], "S1");
    await contracts.escrow.write.openDispute(
      [transferId, DisputeReason.Missing, zeroHash],
      { account: retailerB.account },
    );
    return { transferId, disputeId: await contracts.escrow.read.disputeCount() };
  }

  const resolve = (
    { escrow }: Contracts,
    disputeId: bigint,
    outcome: number,
    amountToOwner = 0n,
  ) =>
    escrow.write.resolveDispute([disputeId, outcome, amountToOwner], {
      account: resolver.account,
    });

  // ---------------------------------------------------------- openDispute

  describe("openDispute", function () {
    scenario("damage dispute is opened: pallet Disputed, sender's deposit frozen", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, retailerB, warehouseC, [7n], "S3");
      const before = await snapshot(contracts);

      await emitWithArgs(
        escrow.write.openDispute([transferId, DisputeReason.Damaged, EVIDENCE], {
          account: warehouseC.account,
        }),
        escrow,
        "DisputeOpened",
        [1n, transferId, 7n, C, DisputeReason.Damaged, EVIDENCE],
      );

      assert.equal(await escrow.read.disputeCount(), 1n);
      assert.equal(await escrow.read.disputeOfTransfer([transferId]), 1n);
      assert.deepEqual(await escrow.read.getDispute([1n]), {
        id: 1n,
        palletId: 7n,
        transferId,
        reporter: C,
        reason: DisputeReason.Damaged,
        evidenceHash: EVIDENCE,
        status: DisputeStatus.Open,
        outcome: Outcome.ReturnToSender,
        amountToOwner: 0n,
      });

      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Disputed,
      );
      const pallet = await escrow.read.getPallet([7n]);
      assert.equal(pallet.status, PalletStatus.Disputed);
      assert.equal(pallet.custodian, B, "the sender is still the custodian");
      assert.equal(pallet.depositor, B);
      assert.equal(pallet.depositAmount, tokens(10), "the sender's deposit stays locked");
      assert.equal(await escrow.read.activeTransferOf([7n]), transferId);

      // Opening a dispute moves no tokens, and the receiver has deposited nothing.
      const after = await snapshot(contracts);
      assert.deepEqual(after.wallets, before.wallets);
      assert.deepEqual(after.locked, before.locked);
      assert.equal(after.locked.C, 0n);
    });

    scenario("two pallets are missing from a shipment: only the received pallets are accepted; disputes on the missing two", seeded, async (contracts) => {
      const { token, escrow } = contracts;
      const transferIds = await dispatch(contracts, supplierA, retailerB, ALL_PALLETS, "S1");
      await approve(contracts, retailerB, 80);

      // 10 expected, 8 received, 2 missing.
      await escrow.write.acceptTransfers([transferIds.slice(0, 8)], {
        account: retailerB.account,
      });
      for (const transferId of transferIds.slice(8)) {
        await escrow.write.openDispute([transferId, DisputeReason.Missing, zeroHash], {
          account: retailerB.account,
        });
      }

      assert.equal(await escrow.read.disputeCount(), 2n);
      assert.equal(await escrow.read.lockedBy([B]), tokens(80));
      assert.equal(await token.read.balanceOf([B]), tokens(120));
      // The sender is the owner, so there is no deposit to freeze, and the
      // contract does not create funds it does not hold.
      assert.equal(await escrow.read.totalLocked(), tokens(80));
      assert.equal(await token.read.balanceOf([A]), tokens(100));

      for (const palletId of ALL_PALLETS) {
        const pallet = await escrow.read.getPallet([palletId]);
        if (palletId <= 8n) {
          assert.equal(pallet.custodian, B);
          assert.equal(pallet.status, PalletStatus.Held);
        } else {
          assert.equal(pallet.custodian, A, "missing pallets are not the receiver's responsibility");
          assert.equal(pallet.status, PalletStatus.Disputed);
          assert.equal(pallet.depositAmount, 0n);
        }
      }
      const dispute = await escrow.read.getDispute([2n]);
      assert.equal(dispute.palletId, 10n);
      assert.equal(dispute.reporter, B);
      assert.equal(dispute.reason, DisputeReason.Missing);
      assert.equal(dispute.evidenceHash, zeroHash);
    });

    scenario("accept or cancel on a disputed transfer: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { transferId } = await disputeFromBToC(contracts);
      // Even with the deposit approved, the receiver cannot accept.
      await approve(contracts, warehouseC, 10);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Disputed],
        );
        await revertWithCustomError(
          escrow.write.acceptTransfers([[transferId]], { account: warehouseC.account }),
          escrow,
          "TransferNotPending",
        );
        await revertWithCustomErrorWithArgs(
          escrow.write.cancelTransfer([transferId], { account: retailerB.account }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Disputed],
        );
      });
    });

    scenario("a disputed pallet cannot be given a new transfer", allAtB, async (contracts) => {
      const { escrow } = contracts;
      await disputeFromBToC(contracts);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.createTransfer([7n, A, shipment("S4")], {
            account: retailerB.account,
          }),
          escrow,
          "PalletNotTransferable",
          [7n, PalletStatus.Disputed],
        );
      });
    });

    scenario("non-receiver opens a dispute: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const [transferId] = await dispatch(contracts, retailerB, warehouseC, [7n], "S3");

      await assertUnchanged(contracts, async () => {
        // The sender, the owner, the Admin, the Resolver and an outsider.
        for (const wallet of [retailerB, supplierA, admin, resolver, outsider]) {
          await revertWithCustomErrorWithArgs(
            escrow.write.openDispute([transferId, DisputeReason.Damaged, EVIDENCE], {
              account: wallet.account,
            }),
            escrow,
            "NotReceiver",
            [transferId, addressOf(wallet)],
          );
        }
      });
      assert.equal(await escrow.read.disputeCount(), 0n);
    });

    scenario("a dispute can only be opened while the transfer is Pending", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const [accepted, cancelled, disputed] = await dispatch(
        contracts, retailerB, warehouseC, [1n, 2n, 3n], "S2",
      );
      await approve(contracts, warehouseC, 10);
      await escrow.write.acceptTransfer([accepted], { account: warehouseC.account });
      await escrow.write.cancelTransfer([cancelled], { account: retailerB.account });
      await escrow.write.openDispute([disputed, DisputeReason.Missing, zeroHash], {
        account: warehouseC.account,
      });

      await assertUnchanged(contracts, async () => {
        for (const [transferId, status] of [
          [accepted, TransferStatus.Accepted],
          [cancelled, TransferStatus.Cancelled],
          [disputed, TransferStatus.Disputed],
        ] as const) {
          await revertWithCustomErrorWithArgs(
            escrow.write.openDispute([transferId, DisputeReason.Damaged, EVIDENCE], {
              account: warehouseC.account,
            }),
            escrow,
            "TransferNotPending",
            [transferId, status],
          );
        }
        await revertWithCustomError(
          escrow.write.openDispute([99n, DisputeReason.Damaged, EVIDENCE], {
            account: warehouseC.account,
          }),
          escrow,
          "TransferNotFound",
        );
      });
      assert.equal(await escrow.read.disputeCount(), 1n);
    });
  });

  // ------------------------------------------------ resolveDispute: access

  describe("resolveDispute access and validation", function () {
    scenario("unauthorised user resolves a dispute: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromBToC(contracts);

      await assertUnchanged(contracts, async () => {
        // The sender, the reporter, the owner, the Admin and an outsider.
        for (const wallet of [retailerB, warehouseC, supplierA, admin, outsider]) {
          for (const [outcome, amount] of [
            [Outcome.ReturnToSender, 0n],
            [Outcome.Reopen, 0n],
            [Outcome.ForfeitToOwner, tokens(10)],
          ] as const) {
            await revertWithCustomErrorWithArgs(
              escrow.write.resolveDispute([disputeId, outcome, amount], {
                account: wallet.account,
              }),
              escrow,
              "AccessControlUnauthorizedAccount",
              [addressOf(wallet), await escrow.read.RESOLVER_ROLE()],
            );
          }
        }
      });
      assert.equal(
        (await escrow.read.getDispute([disputeId])).status,
        DisputeStatus.Open,
      );
    });

    scenario("only the Admin can grant the Resolver role", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const role = await escrow.read.RESOLVER_ROLE();

      await revertWithCustomError(
        escrow.write.grantRole([role, B], { account: retailerB.account }),
        escrow,
        "AccessControlUnauthorizedAccount",
      );
      await revertWithCustomError(
        escrow.write.grantRole([role, B], { account: resolver.account }),
        escrow,
        "AccessControlUnauthorizedAccount",
      );
      assert.equal(await escrow.read.hasRole([role, B]), false);
    });

    scenario("unknown dispute: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      await revertWithCustomErrorWithArgs(
        resolve(contracts, 1n, Outcome.ReturnToSender),
        escrow,
        "DisputeNotFound",
        [1n],
      );
      await revertWithCustomError(escrow.read.getDispute([1n]), escrow, "DisputeNotFound");
      await revertWithCustomError(escrow.read.getDispute([0n]), escrow, "DisputeNotFound");
    });

    scenario("a dispute cannot be resolved twice", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromBToC(contracts);
      await resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(4));

      await assertUnchanged(contracts, async () => {
        for (const [outcome, amount] of [
          [Outcome.ForfeitToOwner, tokens(4)],
          [Outcome.ForfeitToOwner, 0n],
          [Outcome.ReturnToSender, 0n],
          [Outcome.Reopen, 0n],
        ] as const) {
          await revertWithCustomErrorWithArgs(
            resolve(contracts, disputeId, outcome, amount),
            escrow,
            "DisputeNotOpen",
            [disputeId],
          );
        }
      });
    });

    scenario("an amount with ReturnToSender or Reopen: rejected (Q16)", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromBToC(contracts);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          resolve(contracts, disputeId, Outcome.ReturnToSender, tokens(10)),
          escrow,
          "UnexpectedAmount",
          [tokens(10)],
        );
        await revertWithCustomErrorWithArgs(
          resolve(contracts, disputeId, Outcome.Reopen, 1n),
          escrow,
          "UnexpectedAmount",
          [1n],
        );
      });
    });
  });

  // -------------------------------------------------------- ReturnToSender

  describe("resolve with ReturnToSender", function () {
    scenario("custody and deposit stay with the sender", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      const before = await snapshot(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.ReturnToSender),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 7n, Outcome.ReturnToSender, 0n, 0n],
      );

      const after = await snapshot(contracts);
      assert.deepEqual(after.wallets, before.wallets, "no tokens move");
      assert.deepEqual(after.locked, before.locked);

      const pallet = await escrow.read.getPallet([7n]);
      assert.equal(pallet.custodian, B);
      assert.equal(pallet.status, PalletStatus.Held);
      assert.equal(pallet.depositor, B);
      assert.equal(pallet.depositAmount, tokens(10));
      assert.equal(await escrow.read.activeTransferOf([7n]), 0n);

      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Cancelled,
      );
      const dispute = await escrow.read.getDispute([disputeId]);
      assert.equal(dispute.status, DisputeStatus.Resolved);
      assert.equal(dispute.outcome, Outcome.ReturnToSender);
      assert.equal(dispute.amountToOwner, 0n);
    });

    scenario("the closed transfer cannot be accepted, and the pallet can be sent again", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      await resolve(contracts, disputeId, Outcome.ReturnToSender);
      await approve(contracts, warehouseC, 10);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Cancelled],
        );
      });

      // A fresh transfer of the same pallet works normally.
      const [next] = await dispatch(contracts, retailerB, warehouseC, [7n], "S4");
      await escrow.write.acceptTransfer([next], { account: warehouseC.account });
      assert.equal((await escrow.read.getPallet([7n])).custodian, C);
      assert.equal(await escrow.read.lockedBy([C]), tokens(10));
      assert.equal(await escrow.read.lockedBy([B]), tokens(90));
    });

    scenario("when the sender is the owner, the pallet returns to AtOwner", seeded, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromAToB(contracts);

      await resolve(contracts, disputeId, Outcome.ReturnToSender);

      const pallet = await escrow.read.getPallet([3n]);
      assert.equal(pallet.custodian, A);
      assert.equal(pallet.status, PalletStatus.AtOwner);
      assert.equal(await escrow.read.totalLocked(), 0n);
    });
  });

  // ---------------------------------------------------------------- Reopen

  describe("resolve with Reopen", function () {
    scenario("Reopen, then the receiver accepts: normal acceptance", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts, DisputeReason.Missing);
      const before = await snapshot(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.Reopen),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 7n, Outcome.Reopen, 0n, 0n],
      );

      const reopened = await snapshot(contracts);
      assert.deepEqual(reopened.wallets, before.wallets, "no tokens move");
      assert.deepEqual(reopened.locked, before.locked);
      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Pending,
      );
      assert.equal((await escrow.read.getPallet([7n])).status, PalletStatus.InTransfer);
      assert.equal((await escrow.read.getPallet([7n])).custodian, B);
      assert.equal(await escrow.read.activeTransferOf([7n]), transferId);
      assert.equal((await escrow.read.getDispute([disputeId])).outcome, Outcome.Reopen);

      // The receiver now accepts with its own deposit, exactly as usual.
      await approve(contracts, warehouseC, 10);
      await emitWithArgs(
        escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
        escrow,
        "TransferAccepted",
        [transferId, 7n, C, tokens(10), B, tokens(10)],
      );

      assert.equal(await token.read.balanceOf([B]), tokens(110));
      assert.equal(await token.read.balanceOf([C]), tokens(190));
      assert.equal(await escrow.read.lockedBy([B]), tokens(90));
      assert.equal(await escrow.read.lockedBy([C]), tokens(10));
      const pallet = await escrow.read.getPallet([7n]);
      assert.equal(pallet.custodian, C);
      assert.equal(pallet.status, PalletStatus.Held);
    });

    scenario("a reopened transfer still needs the receiver's deposit", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      await resolve(contracts, disputeId, Outcome.Reopen);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomError(
          escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
          token,
          "ERC20InsufficientAllowance",
        );
      });
    });

    scenario("the sender can cancel a reopened transfer", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      await resolve(contracts, disputeId, Outcome.Reopen);

      await escrow.write.cancelTransfer([transferId], { account: retailerB.account });

      const pallet = await escrow.read.getPallet([7n]);
      assert.equal(pallet.status, PalletStatus.Held);
      assert.equal(pallet.custodian, B);
      assert.equal(pallet.depositAmount, tokens(10));
    });

    scenario("a reopened transfer can be disputed again (Q1)", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId: first } = await disputeFromBToC(contracts, DisputeReason.Missing);
      await resolve(contracts, first, Outcome.Reopen);

      // The pallet turned up, but damaged.
      await emitWithArgs(
        escrow.write.openDispute([transferId, DisputeReason.Damaged, EVIDENCE], {
          account: warehouseC.account,
        }),
        escrow,
        "DisputeOpened",
        [2n, transferId, 7n, C, DisputeReason.Damaged, EVIDENCE],
      );

      assert.equal(await escrow.read.disputeOfTransfer([transferId]), 2n, "the latest dispute");
      const original = await escrow.read.getDispute([first]);
      assert.equal(original.status, DisputeStatus.Resolved, "the first dispute stays readable");
      assert.equal(original.outcome, Outcome.Reopen);
      assert.equal(original.reason, DisputeReason.Missing);
      await assertInvariants(contracts);

      // The already resolved first dispute cannot be used to close the second.
      await revertWithCustomError(
        resolve(contracts, first, Outcome.ForfeitToOwner, tokens(10)),
        escrow,
        "DisputeNotOpen",
      );

      await resolve(contracts, 2n, Outcome.ForfeitToOwner, tokens(10));
      assert.equal((await escrow.read.getPallet([7n])).status, PalletStatus.Retired);
      assert.equal(await token.read.balanceOf([A]), tokens(110));
    });
  });

  // -------------------------------------------------------- ForfeitToOwner

  describe("resolve with ForfeitToOwner", function () {
    scenario("full amount: owner paid, pallet Retired", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(10)),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 7n, Outcome.ForfeitToOwner, tokens(10), 0n],
      );

      assert.equal(await token.read.balanceOf([A]), tokens(110), "owner is paid");
      assert.equal(await token.read.balanceOf([B]), tokens(100), "sender gets nothing back");
      assert.equal(await token.read.balanceOf([C]), tokens(200), "receiver is never charged");
      assert.equal(await escrow.read.lockedBy([B]), tokens(90));
      assert.equal(await escrow.read.lockedBy([C]), 0n);
      assert.equal(await escrow.read.totalLocked(), tokens(90));

      assert.deepEqual(await escrow.read.getPallet([7n]), {
        id: 7n,
        packagingType: "EPAL 1 Euro pallet (1200 x 800 mm)",
        owner: A,
        custodian: A,
        status: PalletStatus.Retired,
        depositor: zeroAddress,
        depositAmount: 0n,
      });
      assert.equal(await escrow.read.activeTransferOf([7n]), 0n);
      assert.equal(
        (await escrow.read.getTransfer([transferId])).status,
        TransferStatus.Cancelled,
      );
      const dispute = await escrow.read.getDispute([disputeId]);
      assert.equal(dispute.status, DisputeStatus.Resolved);
      assert.equal(dispute.outcome, Outcome.ForfeitToOwner);
      assert.equal(dispute.amountToOwner, tokens(10));
    });

    scenario("partial amount: owner paid, remainder refunded, pallet Retired", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(4)),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 7n, Outcome.ForfeitToOwner, tokens(4), tokens(6)],
      );

      assert.equal(await token.read.balanceOf([A]), tokens(104));
      assert.equal(await token.read.balanceOf([B]), tokens(106));
      assert.equal(await token.read.balanceOf([C]), tokens(200));
      assert.equal(await escrow.read.lockedBy([B]), tokens(90), "the whole deposit is released");
      assert.equal(await escrow.read.totalLocked(), tokens(90));
      assert.equal((await escrow.read.getPallet([7n])).status, PalletStatus.Retired);
      assert.equal((await escrow.read.getDispute([disputeId])).amountToOwner, tokens(4));
    });

    scenario("amount 0 with a deposit: everything refunded to the depositor, pallet Retired", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.ForfeitToOwner, 0n),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 7n, Outcome.ForfeitToOwner, 0n, tokens(10)],
      );

      assert.equal(await token.read.balanceOf([A]), tokens(100));
      assert.equal(await token.read.balanceOf([B]), tokens(110));
      assert.equal((await escrow.read.getPallet([7n])).status, PalletStatus.Retired);
      assert.equal((await escrow.read.getPallet([7n])).custodian, A);
    });

    scenario("amount above the locked deposit: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromBToC(contracts);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(10) + 1n),
          escrow,
          "AmountExceedsDeposit",
          [tokens(10) + 1n, tokens(10)],
        );
        // B has 100 locked in total, but only 10 on this pallet.
        await revertWithCustomError(
          resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(100)),
          escrow,
          "AmountExceedsDeposit",
        );
      });
      assert.equal(
        (await escrow.read.getDispute([disputeId])).status,
        DisputeStatus.Open,
        "the dispute can still be resolved correctly",
      );
    });

    scenario("no deposit locked: amount 0 retires the pallet and moves no tokens (Q2)", seeded, async (contracts) => {
      const { escrow } = contracts;
      const { transferId, disputeId } = await disputeFromAToB(contracts);
      const before = await snapshot(contracts);

      await emitWithArgs(
        resolve(contracts, disputeId, Outcome.ForfeitToOwner, 0n),
        escrow,
        "DisputeResolved",
        [disputeId, transferId, 3n, Outcome.ForfeitToOwner, 0n, 0n],
      );

      const after = await snapshot(contracts);
      assert.deepEqual(after.wallets, before.wallets);
      assert.deepEqual(after.locked, before.locked);
      const pallet = await escrow.read.getPallet([3n]);
      assert.equal(pallet.status, PalletStatus.Retired);
      assert.equal(pallet.custodian, A);
    });

    scenario("no deposit locked: any amount above 0 is rejected (Q2)", seeded, async (contracts) => {
      const { escrow } = contracts;
      const { disputeId } = await disputeFromAToB(contracts);

      await assertUnchanged(contracts, async () => {
        await revertWithCustomErrorWithArgs(
          resolve(contracts, disputeId, Outcome.ForfeitToOwner, 1n),
          escrow,
          "AmountExceedsDeposit",
          [1n, 0n],
        );
      });
    });

    scenario("transfer of a retired pallet: rejected", allAtB, async (contracts) => {
      const { escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      await resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(10));
      await approve(contracts, warehouseC, 10);

      await assertUnchanged(contracts, async () => {
        // The owner is the custodian of a retired pallet but cannot send it.
        for (const receiver of [B, C]) {
          await revertWithCustomErrorWithArgs(
            escrow.write.createTransfer([7n, receiver, shipment("S9")], {
              account: supplierA.account,
            }),
            escrow,
            "PalletNotTransferable",
            [7n, PalletStatus.Retired],
          );
        }
        // The former custodian has no rights over it any more.
        await revertWithCustomError(
          escrow.write.createTransfer([7n, C, shipment("S9")], {
            account: retailerB.account,
          }),
          escrow,
          "NotCustodian",
        );
        // The old transfer is closed.
        await revertWithCustomErrorWithArgs(
          escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
          escrow,
          "TransferNotPending",
          [transferId, TransferStatus.Cancelled],
        );
      });
    });
  });

  // ------------------------------------------------------------ Accounting

  describe("accounting with disputes", function () {
    scenario("a frozen deposit is released only by the Resolver", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      const { transferId, disputeId } = await disputeFromBToC(contracts);
      await approve(contracts, warehouseC, 10);

      // Nothing the sender or the receiver can do moves the 10 tokens.
      const frozen = await snapshot(contracts);
      for (const attempt of [
        () => escrow.write.acceptTransfer([transferId], { account: warehouseC.account }),
        () => escrow.write.cancelTransfer([transferId], { account: retailerB.account }),
        () => escrow.write.createTransfer([7n, A, shipment("S4")], { account: retailerB.account }),
        () => escrow.write.resolveDispute([disputeId, Outcome.ReturnToSender, 0n], { account: retailerB.account }),
        () => escrow.write.openDispute([transferId, DisputeReason.Missing, zeroHash], { account: warehouseC.account }),
      ]) {
        await assert.rejects(attempt());
      }
      assert.deepEqual(await snapshot(contracts), frozen);

      await resolve(contracts, disputeId, Outcome.ForfeitToOwner, tokens(10));
      assert.equal(await token.read.balanceOf([escrow.address]), tokens(90));
    });

    scenario("totalLocked equals the contract's token balance through demo Steps 3 and 4", allAtB, async (contracts) => {
      const { token, escrow } = contracts;
      await deliver(contracts, retailerB, warehouseC, [1n, 2n, 3n, 4n, 5n], "S2");
      await assertInvariants(contracts);

      // Step 3: pallet 6 is fine, 7 is damaged, 8 is missing.
      const [t6, t7, t8] = await dispatch(contracts, retailerB, warehouseC, [6n, 7n, 8n], "S3");
      await approve(contracts, warehouseC, 10);
      await escrow.write.acceptTransfer([t6], { account: warehouseC.account });
      await escrow.write.openDispute([t7, DisputeReason.Damaged, EVIDENCE], { account: warehouseC.account });
      await assertInvariants(contracts);
      await escrow.write.openDispute([t8, DisputeReason.Missing, zeroHash], { account: warehouseC.account });
      await assertInvariants(contracts);
      assert.equal(await escrow.read.lockedBy([B]), tokens(40));
      assert.equal(await escrow.read.lockedBy([C]), tokens(60));

      // Step 4: forfeit pallet 7, reopen pallet 8, C accepts it.
      await resolve(contracts, 1n, Outcome.ForfeitToOwner, tokens(10));
      await assertInvariants(contracts);
      await resolve(contracts, 2n, Outcome.Reopen);
      await assertInvariants(contracts);
      await approve(contracts, warehouseC, 10);
      await escrow.write.acceptTransfer([t8], { account: warehouseC.account });

      assert.equal(await token.read.balanceOf([A]), tokens(110));
      assert.equal(await token.read.balanceOf([B]), tokens(170));
      assert.equal(await token.read.balanceOf([C]), tokens(130));
      assert.equal(await escrow.read.lockedBy([B]), tokens(20));
      assert.equal(await escrow.read.lockedBy([C]), tokens(70));
      assert.equal(await escrow.read.totalLocked(), tokens(90));
    });
  });
});
