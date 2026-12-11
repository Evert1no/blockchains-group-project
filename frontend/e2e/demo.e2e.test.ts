import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseEther, zeroHash } from 'viem'

import { useActions } from '../src/composables/useActions'
import { useScans } from '../src/composables/useScans'
import { useSession } from '../src/composables/useSession'
import { useTx } from '../src/composables/useTx'
import { DEMO_ACCOUNTS, type DemoAccount } from '../src/services/chain'
import { connect } from '../src/services/deployment'
import {
  disputesFor,
  evidenceMatches,
  hashEvidence,
  isOpen,
  reportableTransfers,
} from '../src/services/disputes'
import { describeError } from '../src/services/errors'
import { formatAmount } from '../src/services/format'
import { custodyChain, describeEvent, loadPalletHistory } from '../src/services/history'
import { palletQrText } from '../src/services/qr'
import { compareShipment, describeScan } from '../src/services/scans'
import {
  formatIdRanges,
  heldPallets,
  incomingShipments,
  pendingIn,
  retiredPallets,
  sendablePallets,
  suggestShipmentLabel,
} from '../src/services/selectors'
import { escrowWrite } from '../src/services/tx'
import { DisputeReason, Outcome, PalletStatus } from '../src/types/contracts'

const [ADMIN, A, B, C, RESOLVER] = DEMO_ACCOUNTS
const session = useSession()
const scans = useScans()
const tx = useTx()
const actions = useActions()

const stopAt = process.env.E2E_STOP_AT ?? ''
const state = () => session.data.value!

// ----------------------------------------------------------- UI stand-ins

function actAs(account: DemoAccount) {
  session.selectAccount(account.index)
}

async function signAndSend(start: () => Promise<boolean>) {
  const outcome = start()
  const plan = tx.dialog.value!.plan
  await tx.confirm()
  expect(tx.dialog.value?.error ?? null, plan.title).toBeNull()
  expect(await outcome, plan.title).toBe(true)
  expect(tx.activity.value[0].status).toBe('confirmed')
  return plan
}

async function signAndFail(start: () => Promise<boolean>) {
  const before = state().blockNumber
  const outcome = start()
  await tx.confirm()
  expect(tx.dialog.value?.phase).toBe('failed')
  const message = tx.dialog.value!.error!
  tx.dismiss()
  expect(await outcome).toBe(false)
  // The call was stopped at simulation: nothing was mined.
  expect(state().blockNumber).toBe(before)
  return message
}

function scanPallets(...palletIds: number[]) {
  return palletIds.map((id) =>
    describeScan(scans.record(palletQrText(BigInt(id))), session.nameOf),
  )
}

function scannedIncoming(): bigint[] {
  const scanned = new Set(
    scans.myScans.value
      .filter((scan) => scan.kind === 'expected' && scan.transferId !== null)
      .map((scan) => scan.transferId),
  )
  return incomingShipments(state(), session.account.value.address)
    .flatMap(pendingIn)
    .map((transfer) => transfer.id)
    .filter((id) => scanned.has(id.toString()))
}

const transferOf = (palletId: number) =>
  state().transfers.findLast((transfer) => transfer.palletId === BigInt(palletId))!

// ---------------------------------------------------------- Expected table

const EXPECTED: Record<string, string[]> = {
  //            A wallet, B wallet, B locked, C wallet, C locked, contract, A holds, B holds, C holds
  Initial: ['100', '200', '0', '200', '0', '0', '1–10', 'none', 'none'],
  'Step 1': ['100', '100', '100', '200', '0', '100', 'none', '1–10', 'none'],
  'Step 2': ['100', '150', '50', '150', '50', '100', 'none', '6–10', '1–5'],
  'Step 3': ['100', '160', '40', '140', '60', '100', 'none', '7–10', '1–6'],
  'Step 4': ['110', '170', '20', '130', '70', '90', '7 (retired)', '9–10', '1–6, 8'],
  'Step 5': ['110', '170', '20', '200', '0', '20', '1–8 (7 retired)', '9–10', 'none'],
}

function row(): string[] {
  const data = state()
  const of = (account: DemoAccount) => data.accounts[account.address]
  const holds = (account: DemoAccount) => {
    const held = heldPallets(data, account.address).map((pallet) => pallet.id)
    const retired = retiredPallets(data, account.address).map((pallet) => pallet.id)
    if (retired.length === 0) return formatIdRanges(held)
    if (held.length === 0) return `${formatIdRanges(retired)} (retired)`
    return `${formatIdRanges([...held, ...retired])} (${formatIdRanges(retired)} retired)`
  }
  // Accounting invariants, checked at every row.
  expect(data.escrowBalance).toBe(data.totalLocked)
  expect(of(A).locked).toBe(0n)
  expect(of(B).locked + of(C).locked).toBe(data.totalLocked)
  expect(of(A).balance + of(B).balance + of(C).balance + data.escrowBalance).toBe(
    parseEther('500'),
  )
  return [
    formatAmount(of(A).balance),
    formatAmount(of(B).balance),
    formatAmount(of(B).locked),
    formatAmount(of(C).balance),
    formatAmount(of(C).locked),
    formatAmount(data.totalLocked),
    holds(A),
    holds(B),
    holds(C),
  ]
}

// ------------------------------------------------------------ The scenario

describe('demonstration through the frontend', () => {
  let stopped = false
  const step = (name: string, body: () => Promise<void>) =>
    it(name, async (context) => {
      if (stopped) return context.skip()
      await body()
    })

  it('connects to a freshly seeded local chain', async () => {
    const connection = await connect(async () =>
      JSON.parse(readFileSync('public/deployment.json', 'utf8')),
    )
    expect(
      connection.status,
      'Start the node and run `npm run seed` in blockchain/ first.',
    ).toBe('ready')
    session.connection.value = connection
    await session.refresh()

    expect(
      state().transfers.length,
      'The chain is not in the initial state. Run `npm run reset` in blockchain/.',
    ).toBe(0)
    expect(row()).toEqual(EXPECTED.Initial)
    expect(state().accounts[ADMIN.address]).toMatchObject({ isAdmin: true, balance: 0n })
    expect(state().accounts[RESOLVER.address]).toMatchObject({ isResolver: true, balance: 0n })
  })

  step('Step 1: A -> B, including a wrong-destination attempt', async () => {
    actAs(A)
    expect(suggestShipmentLabel(state())).toBe('S1')
    // At dispatch A scans the pallets it is sending.
    expect(scanPallets(1)[0]).toBe('Pallet 1 is in the custody of Supplier A and has no open transfer.')
    const dispatch = await signAndSend(() =>
      actions.dispatchShipment(
        B.address,
        sendablePallets(state(), A.address).map((pallet) => pallet.id),
        'S1',
      ),
    )
    expect(dispatch.steps).toHaveLength(10)
    // Creating transfers moves nothing.
    expect(row()).toEqual(EXPECTED.Initial)

    // C scans pallet 1: the application flags an incorrect delivery.
    actAs(C)
    expect(scanPallets(1)[0]).toBe(
      'Incorrect delivery. Pallet 1 is addressed to Retailer B (shipment S1 from Supplier A), not to Warehouse C. Warehouse C cannot accept it.',
    )
    expect(scans.myScans.value[0].kind).toBe('wrong-destination')
    expect(scannedIncoming()).toEqual([])
    // The screen offers C nothing to accept, and the action refuses...
    await expect(actions.confirmReceipt([1n])).rejects.toThrow(
      'Transfer 1 (pallet 1) is addressed to another organisation.',
    )
    // ...and bypassing the frontend does not help: the contract reverts.
    const bypass = await escrowWrite(session.deployment.value!, C.index, 'acceptTransfer', [1n]).catch(describeError)
    expect(bypass).toBe(
      'Transfer 1 is addressed to another organisation. Warehouse C cannot accept or dispute it.',
    )
    await session.refresh()
    expect(row()).toEqual(EXPECTED.Initial)

    // B scans all 10, approves 100 tokens and accepts all 10 in one transaction.
    actAs(B)
    const results = scanPallets(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
    expect(results.every((text) => text.endsWith('is expected: shipment S1 from Supplier A.'))).toBe(true)
    // A scan alone changes nothing.
    await session.refresh()
    expect(row()).toEqual(EXPECTED.Initial)

    const received = scannedIncoming()
    expect(received).toHaveLength(10)
    const receipt = await signAndSend(() => actions.confirmReceipt(received))
    expect(receipt.steps.map((s) => s.label)).toEqual([
      'Approve 100 CPT to the escrow contract',
      'Accept 10 pallets (1–10)',
    ])
    expect(row()).toEqual(EXPECTED['Step 1'])
  })

  step('Step 2: B -> C', async () => {
    actAs(B)
    expect(suggestShipmentLabel(state())).toBe('S2')
    await signAndSend(() => actions.dispatchShipment(C.address, [1n, 2n, 3n, 4n, 5n], 'S2'))

    actAs(C)
    scanPallets(1, 2, 3, 4, 5)
    const receipt = await signAndSend(() => actions.confirmReceipt(scannedIncoming()))
    expect(receipt.details).toContain('Deposit locked from Warehouse C: 50 CPT (10 CPT per pallet).')
    expect(receipt.details).toContain('Deposit refunded to Retailer B in the same transaction: 50 CPT.')
    expect(row()).toEqual(EXPECTED['Step 2'])
  })

  step('Step 3: partial delivery and damage', async () => {
    actAs(B)
    await signAndSend(() => actions.dispatchShipment(C.address, [6n, 7n, 8n], 'S3'))
    if (stopAt === 's3-dispatched') {
      stopped = true
      return
    }

    // C scans the delivery: pallet 6 is fine, pallet 7 is damaged, pallet 8 is missing.
    actAs(C)
    scanPallets(6, 7)
    const [shipment] = incomingShipments(state(), C.address)
    expect(shipment.label).toBe('S3')
    const expected = pendingIn(shipment).map((transfer) => transfer.palletId)
    const comparison = compareShipment(
      expected,
      scans.myScans.value.filter((s) => s.shipment === 'S3').map((s) => BigInt(s.palletId!)),
    )
    expect(comparison).toEqual({ matched: [6n, 7n], missing: [8n], unexpected: [] })

    const t6 = transferOf(6).id
    const t7 = transferOf(7).id
    const t8 = transferOf(8).id
    expect(reportableTransfers(state(), C.address).map((t) => t.id)).toEqual([t6, t7, t8])

    // C accepts pallet 6 only (pallet 7 is unticked because it is damaged).
    await signAndSend(() => actions.confirmReceipt([t6]))

    // C opens a Damaged dispute on pallet 7, with a photo hash, and a Missing dispute on pallet 8.
    const photo = new TextEncoder().encode('demo photo: pallet 7, two broken deck boards')
    const evidence = hashEvidence(photo)
    const damaged = await signAndSend(() => actions.openDispute(t7, DisputeReason.Damaged, evidence))
    expect(damaged.details).toContain("Retailer B's deposit of 10 CPT is frozen until the Resolver decides.")
    await signAndSend(() => actions.openDispute(t8, DisputeReason.Missing, zeroHash))
    expect(reportableTransfers(state(), C.address)).toEqual([])

    // B tries to cancel the transfer of pallet 7, and C tries to accept it. Both fail.
    actAs(B)
    expect(await signAndFail(() => actions.cancelTransfers([t7]))).toBe(
      `Transfer ${t7} is disputed, not pending.`,
    )
    actAs(C)
    await expect(actions.confirmReceipt([t7])).rejects.toThrow(
      `Transfer ${t7} (pallet 7) is disputed, not pending.`,
    )
    const bypass = await escrowWrite(session.deployment.value!, C.index, 'acceptTransfer', [t7]).catch(describeError)
    expect(bypass).toBe(`Transfer ${t7} is disputed, not pending.`)

    // B tries to resolve a dispute itself. The contract rejects it.
    actAs(B)
    expect(await signAndFail(() => actions.resolveDispute(1n, Outcome.ReturnToSender, 0n))).toBe(
      'Retailer B does not have the role required for this action.',
    )

    // B's 20 tokens on pallets 7 and 8 stay locked and frozen.
    expect(row()).toEqual(EXPECTED['Step 3'])
    const open = disputesFor(state()).filter(isOpen)
    expect(open.map((view) => [view.pallet.id, view.lockedDeposit, view.depositor])).toEqual([
      [8n, parseEther('10'), B.address],
      [7n, parseEther('10'), B.address],
    ])
    // The Resolver can check the photo against the on-chain hash.
    const onChain = state().disputes[0].evidenceHash
    expect(evidenceMatches(hashEvidence(photo), onChain)).toBe(true)
    expect(evidenceMatches(hashEvidence(new TextEncoder().encode('another photo')), onChain)).toBe(false)

    if (stopAt === 'step3') stopped = true
  })

  step('Step 4: dispute resolution', async () => {
    actAs(RESOLVER)
    const forfeit = await signAndSend(() =>
      actions.resolveDispute(1n, Outcome.ForfeitToOwner, parseEther('10')),
    )
    expect(forfeit.title).toBe('Resolve dispute 1 on pallet 7: Forfeit to owner (10 CPT)')
    expect(forfeit.details).toContain("Supplier A is paid 10 CPT from Retailer B's deposit.")
    expect(state().pallets[6]).toMatchObject({ status: PalletStatus.Retired, custodian: A.address })
    expect(await signAndFail(() => actions.resolveDispute(1n, Outcome.Reopen, 0n))).toBe(
      'Dispute 1 has already been resolved.',
    )

    // Pallet 8 turns up. The Resolver reopens its transfer.
    await signAndSend(() => actions.resolveDispute(2n, Outcome.Reopen, 0n))

    // C accepts pallet 8 normally.
    actAs(C)
    expect(scanPallets(8)[0]).toBe('Pallet 8 is expected: shipment S3 from Retailer B.')
    const received = scannedIncoming()
    expect(received).toEqual([transferOf(8).id])
    await signAndSend(() => actions.confirmReceipt(received))
    expect(row()).toEqual(EXPECTED['Step 4'])
  })

  step('Step 5: C -> A', async () => {
    actAs(C)
    const returning = sendablePallets(state(), C.address).map((pallet) => pallet.id)
    expect(formatIdRanges(returning)).toBe('1–6, 8')
    await signAndSend(() => actions.dispatchShipment(A.address, returning, 'S5'))

    actAs(A)
    scanPallets(1, 2, 3, 4, 5, 6, 8)
    const receipt = await signAndSend(() => actions.confirmReceipt(scannedIncoming()))
    // A provides no deposit, so there is no approval step.
    expect(receipt.steps.map((s) => s.label)).toEqual(['Accept 7 pallets (1–6, 8)'])
    expect(receipt.details[0]).toBe('Supplier A owns these pallets, so no deposit is taken.')
    expect(row()).toEqual(EXPECTED['Step 5'])

    // The retired pallet cannot be sent again.
    expect(sendablePallets(state(), A.address).map((pallet) => pallet.id)).not.toContain(7n)
    expect(scanPallets(7)[0]).toBe('Pallet 7 is retired and can no longer be transferred.')
    expect(tx.activity.value.every((entry) => entry.status !== 'pending')).toBe(true)
  })

  step('the history of each pallet can be rebuilt from contract events', async () => {
    const deployment = session.deployment.value!
    const names = (addresses: readonly `0x${string}`[]) => addresses.map(session.nameOf)

    // Pallet 7: reported damaged, forfeited and retired.
    const pallet7 = await loadPalletHistory(deployment, 7n)
    expect(pallet7.map((entry) => entry.event.name)).toEqual([
      'PalletRegistered',
      'TransferCreated',
      'TransferAccepted',
      'TransferCreated',
      'DisputeOpened',
      'DisputeResolved',
    ])
    expect(names(custodyChain(pallet7))).toEqual(['Supplier A', 'Retailer B', 'Supplier A'])
    expect(describeEvent(pallet7[4].event, session.nameOf)).toContain(
      'Warehouse C reported it damaged instead of accepting transfer #17 (dispute #1). Evidence hash recorded.',
    )
    expect(describeEvent(pallet7[5].event, session.nameOf)).toContain(
      '10 CPT went to the owner, 0 CPT back to the depositor, and the pallet was retired.',
    )

    // Pallet 8: reported missing, reopened, accepted and returned to its owner.
    const pallet8 = await loadPalletHistory(deployment, 8n)
    expect(pallet8.map((entry) => entry.event.name)).toEqual([
      'PalletRegistered',
      'TransferCreated',
      'TransferAccepted',
      'TransferCreated',
      'DisputeOpened',
      'DisputeResolved',
      'TransferAccepted',
      'TransferCreated',
      'TransferAccepted',
    ])
    expect(names(custodyChain(pallet8))).toEqual([
      'Supplier A',
      'Retailer B',
      'Warehouse C',
      'Supplier A',
    ])
    expect(describeEvent(pallet8[8].event, session.nameOf)).toBe(
      'Supplier A confirmed receipt (transfer #25), became custodian and provided no deposit, being the owner. Warehouse C was refunded 10 CPT.',
    )

    // Pallet 10 never left Retailer B.
    const pallet10 = await loadPalletHistory(deployment, 10n)
    expect(names(custodyChain(pallet10))).toEqual(['Supplier A', 'Retailer B'])

    // Entries are in chain order and carry real block times and transaction hashes.
    for (const history of [pallet7, pallet8, pallet10]) {
      const blocks = history.map((entry) => entry.blockNumber)
      expect(blocks).toEqual([...blocks].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
      expect(history.every((entry) => entry.timestamp > 1_700_000_000n)).toBe(true)
      expect(new Set(history.map((entry) => entry.transactionHash)).size).toBe(history.length)
    }
  })
})
