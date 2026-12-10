// Runs the Section 9 demonstration on an in-process chain, so that the demo
// script's scenario and its expected-balances table are verified on every
// test run. Also checks the ABI file committed for the frontend.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import hre, { network } from "hardhat";

import { readAbiFile, renderAbiFile } from "../scripts/lib/files.js";
import {
  EXPECTED,
  assertFreshState,
  formatTable,
  runDemo,
} from "../scripts/lib/scenario.js";
import { deployAndSeed } from "../scripts/lib/setup.js";

describe("Section 9 demonstration", async function () {
  const { viem, networkHelpers } = await network.create();

  async function seeded() {
    return deployAndSeed(viem);
  }

  it("the seed produces the initial state", async function () {
    const ctx = await networkHelpers.loadFixture(seeded);

    await assertFreshState(ctx);
    const [addrs, names] = await ctx.escrow.read.getOrganisations();
    assert.equal(addrs.length, 3);
    assert.deepEqual(names, ["Supplier A", "Retailer B", "Warehouse C"]);
    assert.equal(
      await ctx.escrow.read.hasRole([
        await ctx.escrow.read.RESOLVER_ROLE(),
        ctx.resolver.account.address,
      ]),
      true,
    );
  });

  it("all five steps match the expected-balances table", async function () {
    const ctx = await networkHelpers.loadFixture(seeded);
    const output: string[] = [];

    const rows = await runDemo(ctx, (line) => output.push(line));

    assert.deepEqual(rows, EXPECTED);
    assert.equal(rows.length, 6);
    // Four calls in the scenario must revert, and each is reported.
    assert.equal(output.filter((line) => line.startsWith("  x  ")).length, 4);
    assert.ok(output.join("\n").includes(formatTable(EXPECTED)));
  });

  it("the demo refuses to start from a non-initial state", async function () {
    const ctx = await networkHelpers.loadFixture(seeded);
    await runDemo(ctx, () => {});

    await assert.rejects(assertFreshState(ctx), /not in the initial seeded state/);
    await assert.rejects(runDemo(ctx, () => {}), /Initial: contract state differs/);
  });

  it("the expected table prints as in the specification", function () {
    const lines = formatTable(EXPECTED).split("\n");
    const cells = (line: string) => line.split("|").slice(1, -1).map((cell) => cell.trim());

    assert.deepEqual(cells(lines[0]), [
      "After", "A wallet", "B wallet", "B locked", "C wallet", "C locked",
      "Contract total", "A holds", "B holds", "C holds",
    ]);
    assert.deepEqual(cells(lines[2]), ["Initial", "100", "200", "0", "200", "0", "0", "1-10", "-", "-"]);
    assert.deepEqual(cells(lines[6]), ["Step 4", "110", "170", "20", "130", "70", "90", "7 (retired)", "9-10", "1-6, 8"]);
    assert.deepEqual(cells(lines[7]), ["Step 5", "110", "170", "20", "200", "0", "20", "1-8 (7 retired)", "9-10", "-"]);
  });

  it("the ABI file committed for the frontend is up to date", async function () {
    const expected = renderAbiFile(
      (await hre.artifacts.readArtifact("MockToken")).abi,
      (await hre.artifacts.readArtifact("CircularPackEscrow")).abi,
    );
    assert.equal(
      readAbiFile(),
      expected,
      "frontend/src/generated/abi.ts is missing or stale. Run `npm run abi` in blockchain/.",
    );
  });
});
