import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, parseEther, stringToHex, toFunctionSelector, zeroHash } from "viem";

const Mode = { Off: 0, Swallow: 1, Propagate: 2 } as const;
const PalletStatus = { AtOwner: 0, Held: 1, InTransfer: 2, Disputed: 3, Retired: 4 } as const;
const TransferStatus = { Pending: 0, Accepted: 1, Cancelled: 2, Disputed: 3 } as const;
const Outcome = { ReturnToSender: 0, Reopen: 1, ForfeitToOwner: 2 } as const;

const tokens = (amount: number) => parseEther(String(amount));
const S = stringToHex("S", { size: 32 });
const REENTRANT_CALL = toFunctionSelector("ReentrancyGuardReentrantCall()");

describe("CircularPackEscrow reentrancy", async function () {
  const { viem, networkHelpers } = await network.create();
  const [, supplierA, warehouseC, resolver] = await viem.getWalletClients();
  const A = getAddress(supplierA.account.address);
  const C = getAddress(warehouseC.account.address);

  async function attackReady() {
    const token = await viem.deployContract("HookToken");
    const escrow = await viem.deployContract("CircularPackEscrow", [token.address]);
    const attacker = await viem.deployContract("ReentrantOrganisation", [
      escrow.address,
      token.address,
    ]);
    const M = getAddress(attacker.address);

    await escrow.write.registerOrganisation([A, "Supplier A"]);
    await escrow.write.registerOrganisation([M, "Hostile M"]);
    await escrow.write.registerOrganisation([C, "Warehouse C"]);
    await escrow.write.grantRole([
      await escrow.read.RESOLVER_ROLE(),
      resolver.account.address,
    ]);
    await token.write.mint([M, tokens(100)]);
    await token.write.mint([C, tokens(100)]);
    await token.write.approve([escrow.address, tokens(100)], { account: warehouseC.account });

    await escrow.write.registerPallet([1n], { account: supplierA.account });
    await escrow.write.registerPallet([2n], { account: supplierA.account });

    await escrow.write.createTransfer([1n, M, S], { account: supplierA.account }); // transfer 1
    await attacker.write.accept([1n]);
    await escrow.write.createTransfer([2n, M, S], { account: supplierA.account }); // transfer 2
    await attacker.write.createTransfer([1n, C]); // transfer 3

    return { token, escrow, attacker, M };
  }

  type Setup = Awaited<ReturnType<typeof attackReady>>;

  async function state({ token, escrow, M }: Setup) {
    return {
      wallets: {
        M: await token.read.balanceOf([M]),
        C: await token.read.balanceOf([C]),
        A: await token.read.balanceOf([A]),
        escrow: await token.read.balanceOf([escrow.address]),
      },
      locked: {
        M: await escrow.read.lockedBy([M]),
        C: await escrow.read.lockedBy([C]),
        total: await escrow.read.totalLocked(),
      },
      pallets: [await escrow.read.getPallet([1n]), await escrow.read.getPallet([2n])],
      transfers: [
        await escrow.read.getTransfer([1n]),
        await escrow.read.getTransfer([2n]),
        await escrow.read.getTransfer([3n]),
      ],
    };
  }

  it("the setup is as described and the hook really runs", async function () {
    const setup = await networkHelpers.loadFixture(attackReady);
    const before = await state(setup);
    assert.equal(before.locked.M, tokens(10));
    assert.equal(before.pallets[0].custodian, setup.M);
    assert.equal(before.transfers[1].status, TransferStatus.Pending);
    assert.equal(before.transfers[2].status, TransferStatus.Pending);

    // Unarmed, the hostile organisation is refunded like anyone else.
    await setup.escrow.write.acceptTransfer([3n], { account: warehouseC.account });
    const after = await state(setup);
    assert.equal(after.wallets.M, tokens(100));
    assert.equal(after.locked.C, tokens(10));
    assert.equal(await setup.attacker.read.attempts(), 0n);
  });

  it("a re-entrant accept during the refund is blocked, and the refund still completes", async function () {
    const setup = await networkHelpers.loadFixture(attackReady);
    const { escrow, attacker, M } = setup;
    await attacker.write.arm([Mode.Swallow, 2n, 1n]);

    await escrow.write.acceptTransfer([3n], { account: warehouseC.account });

    // The attack ran once, inside the refund, and was stopped by the guard.
    assert.equal(await attacker.read.attempts(), 1n);
    assert.equal(await attacker.read.reentrySucceeded(), false);
    assert.equal(await attacker.read.lastErrorSelector(), REENTRANT_CALL);

    // The outer acceptance took effect exactly once.
    const after = await state(setup);
    assert.equal(after.pallets[0].custodian, C);
    assert.equal(after.pallets[0].depositor, C);
    assert.equal(after.wallets.M, tokens(100), "M is refunded its 10, once");
    assert.equal(after.wallets.C, tokens(90));
    assert.equal(after.locked.M, 0n);
    assert.equal(after.locked.C, tokens(10));
    assert.equal(after.locked.total, tokens(10));
    assert.equal(after.wallets.escrow, after.locked.total);

    // The transfer M tried to accept from inside the refund is untouched.
    assert.equal(after.transfers[1].status, TransferStatus.Pending);
    assert.equal(after.pallets[1].custodian, A);
    assert.equal(after.pallets[1].status, PalletStatus.InTransfer);

    // M can still accept it afterwards, in the ordinary way.
    await attacker.write.arm([Mode.Off, 0n, 0n]);
    await attacker.write.accept([2n]);
    assert.equal((await escrow.read.getPallet([2n])).custodian, M);
  });

  it("state is already final when the refund is paid (checks-effects-interactions)", async function () {
    const setup = await networkHelpers.loadFixture(attackReady);
    const { escrow, attacker } = setup;
    await attacker.write.arm([Mode.Swallow, 2n, 1n]);

    await escrow.write.acceptTransfer([3n], { account: warehouseC.account });

    assert.equal(await attacker.read.seenCustodian(), C);
    assert.equal(await attacker.read.seenDepositor(), C);
    assert.equal(await attacker.read.seenLockedByThis(), 0n);
    assert.equal(await attacker.read.seenTotalLocked(), tokens(10));
    assert.equal(await attacker.read.seenEscrowBalance(), tokens(10));
  });

  it("if the hostile organisation lets the failure propagate, the whole acceptance reverts and nothing changes", async function () {
    const setup = await networkHelpers.loadFixture(attackReady);
    const { escrow, attacker } = setup;
    await attacker.write.arm([Mode.Propagate, 2n, 1n]);
    const before = await state(setup);

    await viem.assertions.revertWithCustomError(
      escrow.write.acceptTransfer([3n], { account: warehouseC.account }),
      escrow,
      "ReentrancyGuardReentrantCall",
    );
    await viem.assertions.revertWithCustomError(
      escrow.write.acceptTransfers([[3n]], { account: warehouseC.account }),
      escrow,
      "ReentrancyGuardReentrantCall",
    );

    assert.deepEqual(await state(setup), before);
    assert.equal(await attacker.read.attempts(), 0n, "the attempts were rolled back too");
  });

  it("a re-entrant accept during a forfeit refund is blocked", async function () {
    const setup = await networkHelpers.loadFixture(attackReady);
    const { token, escrow, attacker, M } = setup;

    await escrow.write.openDispute([3n, 1, zeroHash], { account: warehouseC.account });
    await attacker.write.arm([Mode.Swallow, 2n, 1n]);

    await escrow.write.resolveDispute([1n, Outcome.ForfeitToOwner, tokens(4)], {
      account: resolver.account,
    });

    assert.equal(await attacker.read.attempts(), 1n);
    assert.equal(await attacker.read.reentrySucceeded(), false);
    assert.equal(await attacker.read.lastErrorSelector(), REENTRANT_CALL);

    assert.equal(await token.read.balanceOf([A]), tokens(4));
    assert.equal(await token.read.balanceOf([M]), tokens(96));
    assert.equal(await escrow.read.totalLocked(), 0n);
    assert.equal(await token.read.balanceOf([escrow.address]), 0n);
    assert.equal((await escrow.read.getPallet([1n])).status, PalletStatus.Retired);
    // Seen from inside the callback, the pallet was already retired with its owner.
    assert.equal(await attacker.read.seenCustodian(), A);
    assert.equal(await attacker.read.seenLockedByThis(), 0n);
    assert.equal((await escrow.read.getTransfer([2n])).status, TransferStatus.Pending);
  });
});
