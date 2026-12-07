import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther } from "viem";

// Smoke test for the scaffold. It is replaced by the Section 8 scenarios
// once the contract functions are implemented.
describe("Scaffold", async function () {
  const { viem } = await network.create();
  const [admin, supplierA] = await viem.getWalletClients();

  it("deploys the token and the escrow", async function () {
    const token = await viem.deployContract("MockToken");
    const escrow = await viem.deployContract("CircularPackEscrow", [
      token.address,
    ]);

    assert.equal(await token.read.decimals(), 18);
    assert.equal(await escrow.read.DEPOSIT_AMOUNT(), parseEther("10"));
    assert.equal(await escrow.read.totalLocked(), 0n);
    assert.equal(
      await escrow.read.hasRole([
        await escrow.read.DEFAULT_ADMIN_ROLE(),
        admin.account.address,
      ]),
      true,
    );
  });

  it("lets only the deployer mint test tokens", async function () {
    const token = await viem.deployContract("MockToken");

    await token.write.mint([supplierA.account.address, parseEther("100")]);
    assert.equal(
      await token.read.balanceOf([supplierA.account.address]),
      parseEther("100"),
    );

    await viem.assertions.revertWithCustomError(
      token.write.mint([supplierA.account.address, 1n], {
        account: supplierA.account,
      }),
      token,
      "OwnableUnauthorizedAccount",
    );
  });
});
