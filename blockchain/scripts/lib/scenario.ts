// The demonstration of specification Section 9: five steps, with the state
// read from the contracts after each one and compared with the expected-
// balances table. Used by demo.ts, preview.ts and test/Demo.ts.

import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  formatEther,
  keccak256,
  parseEther,
  stringToHex,
  toHex,
  zeroHash,
  type Hash,
} from "viem";
import type { WalletClient } from "@nomicfoundation/hardhat-viem/types";

import {
  PALLET_IDS,
  addressOf,
  mined,
  type DemoContext,
} from "./setup.js";

type Log = (line: string) => void;

const PalletStatus = { AtOwner: 0, Held: 1, InTransfer: 2, Disputed: 3, Retired: 4 };
const DisputeReason = { Missing: 0, Damaged: 1 };
const Outcome = { ReturnToSender: 0, Reopen: 1, ForfeitToOwner: 2 };

const TOTAL_SUPPLY = 500;

/** One row of the Section 9 table. Amounts are whole test tokens. */
export interface Row {
  after: string;
  aWallet: number;
  bWallet: number;
  bLocked: number;
  cWallet: number;
  cLocked: number;
  contractTotal: number;
  aHolds: number[];
  bHolds: number[];
  cHolds: number[];
  retired: number[];
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * The expected-balances table of specification Section 9.
 *
 * One correction: the specification's Step 3 row lists "6-10" under
 * "B holds", but pallet 6 is accepted by C in that step. The row's own
 * numbers (B locked 40, C holds 1-6) and its footnote give 7-10, which is
 * what is expected here. See docs/open-questions.md, Q17.
 */
export const EXPECTED: Row[] = [
  { after: "Initial", aWallet: 100, bWallet: 200, bLocked: 0, cWallet: 200, cLocked: 0, contractTotal: 0, aHolds: range(1, 10), bHolds: [], cHolds: [], retired: [] },
  { after: "Step 1", aWallet: 100, bWallet: 100, bLocked: 100, cWallet: 200, cLocked: 0, contractTotal: 100, aHolds: [], bHolds: range(1, 10), cHolds: [], retired: [] },
  { after: "Step 2", aWallet: 100, bWallet: 150, bLocked: 50, cWallet: 150, cLocked: 50, contractTotal: 100, aHolds: [], bHolds: range(6, 10), cHolds: range(1, 5), retired: [] },
  { after: "Step 3", aWallet: 100, bWallet: 160, bLocked: 40, cWallet: 140, cLocked: 60, contractTotal: 100, aHolds: [], bHolds: range(7, 10), cHolds: range(1, 6), retired: [] },
  { after: "Step 4", aWallet: 110, bWallet: 170, bLocked: 20, cWallet: 130, cLocked: 70, contractTotal: 90, aHolds: [7], bHolds: [9, 10], cHolds: [...range(1, 6), 8], retired: [7] },
  { after: "Step 5", aWallet: 110, bWallet: 170, bLocked: 20, cWallet: 200, cLocked: 0, contractTotal: 20, aHolds: range(1, 8), bHolds: [9, 10], cHolds: [], retired: [7] },
];

// ------------------------------------------------------------- Formatting

/** Turns [1,2,3,5] into "1-3, 5". */
function ranges(ids: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < ids.length; ) {
    let j = i;
    while (j + 1 < ids.length && ids[j + 1] === ids[j] + 1) j++;
    parts.push(i === j ? `${ids[i]}` : `${ids[i]}-${ids[j]}`);
    i = j + 1;
  }
  return parts.join(", ");
}

function holds(ids: number[], retired: number[]) {
  if (ids.length === 0) return "-";
  const retiredHere = ids.filter((id) => retired.includes(id));
  if (retiredHere.length === 0) return ranges(ids);
  if (retiredHere.length === ids.length) return `${ranges(ids)} (retired)`;
  return `${ranges(ids)} (${ranges(retiredHere)} retired)`;
}

const COLUMNS: [string, (row: Row) => string][] = [
  ["After", (r) => r.after],
  ["A wallet", (r) => String(r.aWallet)],
  ["B wallet", (r) => String(r.bWallet)],
  ["B locked", (r) => String(r.bLocked)],
  ["C wallet", (r) => String(r.cWallet)],
  ["C locked", (r) => String(r.cLocked)],
  ["Contract total", (r) => String(r.contractTotal)],
  ["A holds", (r) => holds(r.aHolds, r.retired)],
  ["B holds", (r) => holds(r.bHolds, r.retired)],
  ["C holds", (r) => holds(r.cHolds, r.retired)],
];

export function formatTable(rows: Row[]): string {
  const cells = [
    COLUMNS.map(([title]) => title),
    ...rows.map((row) => COLUMNS.map(([, value]) => value(row))),
  ];
  const widths = COLUMNS.map((_, column) =>
    Math.max(...cells.map((line) => line[column].length)),
  );
  const line = (values: string[]) =>
    `| ${values.map((value, i) => value.padEnd(widths[i])).join(" | ")} |`;
  const separator = `|${widths.map((width) => "-".repeat(width + 2)).join("|")}|`;
  return [line(cells[0]), separator, ...cells.slice(1).map(line)].join("\n");
}

// ---------------------------------------------------------- Reading state

/** Reads one table row from the contracts and checks the accounting invariants. */
export async function readRow(ctx: DemoContext, after: string): Promise<Row> {
  const { token, escrow, supplierA, retailerB, warehouseC } = ctx;
  const A = addressOf(supplierA);
  const B = addressOf(retailerB);
  const C = addressOf(warehouseC);

  const whole = (amount: bigint) => {
    const value = Number(formatEther(amount));
    if (!Number.isInteger(value)) {
      throw new Error(`${after}: expected a whole number of tokens, got ${formatEther(amount)}`);
    }
    return value;
  };

  const pallets = await Promise.all(
    (await escrow.read.getPalletIds()).map((id) => escrow.read.getPallet([id])),
  );
  const heldBy = (org: string) =>
    pallets.filter((p) => p.custodian === org).map((p) => Number(p.id));

  const contractBalance = whole(await token.read.balanceOf([escrow.address]));
  const row: Row = {
    after,
    aWallet: whole(await token.read.balanceOf([A])),
    bWallet: whole(await token.read.balanceOf([B])),
    bLocked: whole(await escrow.read.lockedBy([B])),
    cWallet: whole(await token.read.balanceOf([C])),
    cLocked: whole(await escrow.read.lockedBy([C])),
    contractTotal: whole(await escrow.read.totalLocked()),
    aHolds: heldBy(A),
    bHolds: heldBy(B),
    cHolds: heldBy(C),
    retired: pallets
      .filter((p) => p.status === PalletStatus.Retired)
      .map((p) => Number(p.id)),
  };

  const problems: string[] = [];
  if (contractBalance !== row.contractTotal) {
    problems.push(`contract holds ${contractBalance} tokens but totalLocked is ${row.contractTotal}`);
  }
  if (whole(await escrow.read.lockedBy([A])) !== 0) {
    problems.push("the owner has tokens locked");
  }
  if (row.bLocked + row.cLocked !== row.contractTotal) {
    problems.push("B locked plus C locked differs from the contract total");
  }
  if (row.aWallet + row.bWallet + row.cWallet + contractBalance !== TOTAL_SUPPLY) {
    problems.push(`wallets plus contract do not add up to ${TOTAL_SUPPLY}`);
  }
  if (pallets.some((p) => p.owner !== A)) {
    problems.push("a pallet's owner changed");
  }
  if (problems.length > 0) {
    throw new Error(`${after}: ${problems.join("; ")}`);
  }
  return row;
}

/**
 * Throws unless the chain is in the freshly seeded state. The expected
 * table only holds from there, so the demo refuses to run otherwise.
 */
export async function assertFreshState(ctx: DemoContext) {
  const { escrow } = ctx;
  const hint = "Restart the node (`npm run node`) and run `npm run seed` first.";

  const transfers = await escrow.read.transferCount();
  if (transfers !== 0n) {
    throw new Error(
      `The chain is not in the initial seeded state: ${transfers} transfers already exist. ${hint}`,
    );
  }
  const row = await readRow(ctx, "Initial");
  if (JSON.stringify(row) !== JSON.stringify(EXPECTED[0])) {
    throw new Error(
      `The chain is not in the initial seeded state.\n${formatTable([row])}\n${hint}`,
    );
  }
}

// ------------------------------------------------------------ The scenario

/**
 * Runs the five steps of Section 9 and returns the six table rows read from
 * the contracts. Throws if a step fails, if a call that must revert does
 * not, or if any row differs from the expected table.
 */
export async function runDemo(
  ctx: DemoContext,
  log: Log = console.log,
): Promise<Row[]> {
  const { token, escrow, publicClient, supplierA, retailerB, warehouseC, resolver } = ctx;
  const names = new Map([
    [addressOf(supplierA), "A"],
    [addressOf(retailerB), "B"],
    [addressOf(warehouseC), "C"],
  ]);
  const name = (wallet: WalletClient) => names.get(addressOf(wallet)) ?? "?";

  const rows: Row[] = [];
  const tx = (hash: Promise<Hash>) => mined(publicClient, hash);
  const ok = (text: string) => log(`  ok ${text}`);

  async function checkpoint(after: string) {
    const row = await readRow(ctx, after);
    const expected = EXPECTED[rows.length];
    rows.push(row);
    if (JSON.stringify(row) !== JSON.stringify(expected)) {
      throw new Error(
        `${after}: contract state differs from the expected table.\n` +
          `Expected:\n${formatTable([expected])}\nActual:\n${formatTable([row])}`,
      );
    }
    log(`  => ${after} matches the expected table`);
  }

  /** Creates one transfer per pallet with a shared shipment ID. */
  async function dispatch(from: WalletClient, to: WalletClient, palletIds: number[], label: string) {
    const transferIds: bigint[] = [];
    for (const palletId of palletIds) {
      await tx(
        escrow.write.createTransfer(
          [BigInt(palletId), addressOf(to), stringToHex(label, { size: 32 })],
          { account: from.account },
        ),
      );
      transferIds.push(await escrow.read.transferCount());
    }
    ok(`${name(from)} dispatches pallets ${ranges(palletIds)} to ${name(to)} as shipment ${label}`);
    return transferIds;
  }

  async function approve(wallet: WalletClient, amount: number) {
    await tx(
      token.write.approve([escrow.address, parseEther(String(amount))], {
        account: wallet.account,
      }),
    );
    ok(`${name(wallet)} approves ${amount} tokens`);
  }

  /** Runs a call that must revert with the given error, and fails otherwise. */
  async function mustRevert(description: string, expectedError: string, call: () => Promise<unknown>) {
    let actual: string;
    try {
      await call();
      throw new Error(`"${description}" must revert, but it succeeded`);
    } catch (error) {
      if (!(error instanceof BaseError)) throw error;
      const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
      actual = error.shortMessage;
      if (reverted instanceof ContractFunctionRevertedError) {
        actual = reverted.data?.errorName ?? actual;
        if (!reverted.data && reverted.raw) {
          // Errors raised by the token are not in the escrow's ABI.
          try {
            actual = decodeErrorResult({ abi: token.abi, data: reverted.raw }).errorName;
          } catch {
            // Keep the short message.
          }
        }
      }
    }
    if (actual !== expectedError) {
      throw new Error(`"${description}" reverted with ${actual}, expected ${expectedError}`);
    }
    log(`  x  ${description}: reverts with ${actual}`);
  }

  // Initial state
  log("\nInitial state");
  await checkpoint("Initial");

  // Step 1
  log("\nStep 1: A -> B, including a wrong-destination attempt");
  const s1 = await dispatch(supplierA, retailerB, range(1, 10), "S1");
  log("     C scans pallet 1: the application flags an incorrect delivery (off-chain observation)");
  await mustRevert("C attempts to accept the transfer of pallet 1", "NotReceiver", () =>
    escrow.write.acceptTransfer([s1[0]], { account: warehouseC.account }),
  );
  await approve(retailerB, 100);
  await tx(escrow.write.acceptTransfers([s1], { account: retailerB.account }));
  ok("B accepts all 10 in one transaction");
  await checkpoint("Step 1");

  // Step 2
  log("\nStep 2: B -> C");
  const s2 = await dispatch(retailerB, warehouseC, range(1, 5), "S2");
  await approve(warehouseC, 50);
  await tx(escrow.write.acceptTransfers([s2], { account: warehouseC.account }));
  ok("C accepts all 5: C locks 50, B is refunded 50");
  await checkpoint("Step 2");

  // Step 3
  log("\nStep 3: partial delivery and damage");
  const [t6, t7, t8] = await dispatch(retailerB, warehouseC, [6, 7, 8], "S3");
  log("     C scans the delivery: pallet 6 is fine, pallet 7 is damaged, pallet 8 is missing");
  await approve(warehouseC, 10);
  await tx(escrow.write.acceptTransfer([t6], { account: warehouseC.account }));
  ok("C accepts pallet 6: C locks 10, B is refunded 10");
  await tx(
    escrow.write.openDispute(
      [t7, DisputeReason.Damaged, keccak256(toHex("demo evidence: photo of pallet 7"))],
      { account: warehouseC.account },
    ),
  );
  const damagedDispute = await escrow.read.disputeCount();
  ok("C opens a Damaged dispute on pallet 7");
  await tx(
    escrow.write.openDispute([t8, DisputeReason.Missing, zeroHash], {
      account: warehouseC.account,
    }),
  );
  const missingDispute = await escrow.read.disputeCount();
  ok("C opens a Missing dispute on pallet 8");
  await mustRevert("B tries to cancel the transfer of pallet 7", "TransferNotPending", () =>
    escrow.write.cancelTransfer([t7], { account: retailerB.account }),
  );
  await mustRevert("C tries to accept the transfer of pallet 7", "TransferNotPending", () =>
    escrow.write.acceptTransfer([t7], { account: warehouseC.account }),
  );
  await mustRevert("B tries to resolve a dispute itself", "AccessControlUnauthorizedAccount", () =>
    escrow.write.resolveDispute([damagedDispute, Outcome.ReturnToSender, 0n], {
      account: retailerB.account,
    }),
  );
  await checkpoint("Step 3");

  // Step 4
  log("\nStep 4: dispute resolution");
  await tx(
    escrow.write.resolveDispute(
      [damagedDispute, Outcome.ForfeitToOwner, parseEther("10")],
      { account: resolver.account },
    ),
  );
  ok("Resolver resolves the pallet 7 dispute with ForfeitToOwner(10): A receives 10, pallet 7 is retired");
  await tx(
    escrow.write.resolveDispute([missingDispute, Outcome.Reopen, 0n], {
      account: resolver.account,
    }),
  );
  ok("Pallet 8 turns up: Resolver resolves its dispute with Reopen");
  await approve(warehouseC, 10);
  await tx(escrow.write.acceptTransfer([t8], { account: warehouseC.account }));
  ok("C accepts pallet 8: C locks 10, B is refunded 10");
  await checkpoint("Step 4");

  // Step 5
  log("\nStep 5: C -> A");
  const s5 = await dispatch(warehouseC, supplierA, [...range(1, 6), 8], "S5");
  await tx(escrow.write.acceptTransfers([s5], { account: supplierA.account }));
  ok("A accepts all 7 without providing a deposit: C is refunded 70");
  await checkpoint("Step 5");

  log("\nExpected balances after each step, read from the contracts:\n");
  log(formatTable(rows));
  log(
    `\nAll ${rows.length} rows match the expected table of specification Section 9 ` +
      `(Step 3 "B holds" corrected to 7-10, see docs/open-questions.md Q17). ` +
      `Wallets plus contract hold ${TOTAL_SUPPLY} tokens in every row. ` +
      `Pallets registered: ${PALLET_IDS.length}.`,
  );
  return rows;
}
