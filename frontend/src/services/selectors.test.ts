import { describe, expect, it } from 'vitest'
import { parseEther } from 'viem'

import {
  A,
  B,
  C,
  RESOLVER,
  initialState,
  midDemoState,
  pallet,
  transfer,
} from '../testing/fixture'
import { PalletStatus, TransferStatus } from '../types/contracts'
import {
  activeTransferOf,
  allOpenShipments,
  checkReceipt,
  completedTransfers,
  disputedIn,
  formatIdRanges,
  groupShipments,
  heldPallets,
  incomingShipments,
  isLabelReused,
  outgoingShipments,
  pendingIn,
  retiredPallets,
  sendablePallets,
  suggestShipmentLabel,
} from './selectors'

const ids = (items: { id: bigint }[]) => items.map((item) => item.id)
const palletIds = (items: { palletId: bigint }[]) => items.map((item) => item.palletId)

describe('formatIdRanges', () => {
  it('collapses consecutive IDs and sorts', () => {
    expect(formatIdRanges([1n, 2n, 3n, 4n, 5n, 6n, 8n])).toBe('1–6, 8')
    expect(formatIdRanges([10n, 9n])).toBe('9–10')
    expect(formatIdRanges([7n])).toBe('7')
    expect(formatIdRanges([3n, 1n, 5n])).toBe('1, 3, 5')
    expect(formatIdRanges([])).toBe('none')
  })
})

describe('pallets', () => {
  it('counts held pallets by custodian', () => {
    const state = midDemoState()
    expect(ids(heldPallets(state, A))).toEqual([])
    expect(ids(heldPallets(state, B))).toEqual([6n, 7n, 8n, 9n, 10n])
    expect(ids(heldPallets(state, C))).toEqual([1n, 2n, 3n, 4n, 5n])
  })

  it('reports retired pallets separately from held ones', () => {
    const state = midDemoState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    expect(ids(heldPallets(state, A))).toEqual([])
    expect(ids(retiredPallets(state, A))).toEqual([7n])
    expect(ids(heldPallets(state, B))).toEqual([6n, 8n, 9n, 10n])
  })

  it('offers only pallets without an open transfer for dispatch', () => {
    const state = midDemoState()
    // B holds 6-10, but 6, 8 and 9 are in transfer and 7 is disputed.
    expect(ids(sendablePallets(state, B))).toEqual([10n])
    expect(ids(sendablePallets(state, C))).toEqual([1n, 2n, 3n, 4n, 5n])
    // The owner cannot send pallets it does not hold.
    expect(ids(sendablePallets(state, A))).toEqual([])
    expect(ids(sendablePallets(initialState(), A))).toHaveLength(10)
  })

  it('never offers a retired pallet for dispatch', () => {
    const state = initialState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    expect(ids(sendablePallets(state, A))).not.toContain(7n)
    expect(ids(sendablePallets(state, A))).toHaveLength(9)
  })

  it('finds the open transfer of a pallet', () => {
    const state = midDemoState()
    expect(activeTransferOf(state, 7n)?.id).toBe(17n)
    expect(activeTransferOf(state, 6n)?.id).toBe(16n)
    // Pallet 10 only has a cancelled transfer and an accepted one.
    expect(activeTransferOf(state, 10n)).toBeUndefined()
    expect(activeTransferOf(state, 1n)).toBeUndefined()
  })
})

describe('shipments', () => {
  it('groups transfers by sender, receiver and shipment ID', () => {
    const shipments = groupShipments(midDemoState().transfers)
    expect(shipments.map((s) => [s.label, s.transfers.length])).toEqual([
      ['S1', 10],
      ['S2', 5],
      ['S3', 3],
      ['S9', 1],
      ['S4', 1],
    ])
  })

  it('keeps two senders that reuse a label apart', () => {
    const shipments = groupShipments([
      transfer(1, 1, A, C, 'S1', TransferStatus.Pending),
      transfer(2, 2, B, C, 'S1', TransferStatus.Pending),
      transfer(3, 3, A, B, 'S1', TransferStatus.Pending),
      transfer(4, 4, A, C, 'S1', TransferStatus.Pending),
    ])
    expect(shipments.map((s) => palletIds(s.transfers))).toEqual([[1n, 4n], [2n], [3n]])
  })

  it('lists what is on its way to an organisation, including disputed transfers', () => {
    const state = midDemoState()
    const [s3] = incomingShipments(state, C)
    expect(incomingShipments(state, C)).toHaveLength(1)
    expect(s3.label).toBe('S3')
    expect(s3.sender).toBe(B)
    expect(palletIds(pendingIn(s3))).toEqual([6n, 8n])
    expect(palletIds(disputedIn(s3))).toEqual([7n])

    expect(incomingShipments(state, A).map((s) => s.label)).toEqual(['S4'])
    expect(incomingShipments(state, B)).toEqual([])
  })

  it('lists what an organisation has in transit', () => {
    const state = midDemoState()
    expect(outgoingShipments(state, B).map((s) => s.label)).toEqual(['S3', 'S4'])
    expect(outgoingShipments(state, C)).toEqual([])
    expect(allOpenShipments(state).map((s) => s.label)).toEqual(['S3', 'S4'])
  })

  it('lists completed transfers newest first, per organisation or all', () => {
    const state = midDemoState()
    // C: five accepted from S2, plus the cancelled transfer 19.
    expect(ids(completedTransfers(state, C))).toEqual([19n, 15n, 14n, 13n, 12n, 11n])
    expect(completedTransfers(state, A)).toHaveLength(10)
    expect(completedTransfers(state)).toHaveLength(16)
    expect(completedTransfers(initialState(), A)).toEqual([])
  })

  it('suggests the next unused label across all organisations', () => {
    expect(suggestShipmentLabel(initialState())).toBe('S1')
    // S9 is the highest label in use, even though it was cancelled.
    expect(suggestShipmentLabel(midDemoState())).toBe('S10')
    const state = initialState()
    state.transfers = [transfer(1, 1, A, B, 'Monday-run', TransferStatus.Pending)]
    expect(suggestShipmentLabel(state)).toBe('S1')
  })

  it('warns when a sender reuses a label for the same receiver', () => {
    const state = midDemoState()
    expect(isLabelReused(state, B, C, 'S3')).toBe(true)
    expect(isLabelReused(state, B, C, ' S2 ')).toBe(true)
    expect(isLabelReused(state, B, A, 'S3')).toBe(false)
    expect(isLabelReused(state, C, B, 'S3')).toBe(false)
    expect(isLabelReused(state, B, C, 'S10')).toBe(false)
  })
})

describe('checkReceipt', () => {
  it('needs a deposit and an approval when a non-owner accepts', () => {
    const check = checkReceipt(midDemoState(), C, [16n, 18n])
    expect(check).toEqual({
      count: 2,
      deposit: parseEther('20'),
      refunds: parseEther('20'),
      approvalNeeded: true,
      problem: null,
    })
  })

  it('needs no approval when the allowance already covers the deposit', () => {
    const state = midDemoState()
    state.accounts[C].allowance = parseEther('20')
    expect(checkReceipt(state, C, [16n, 18n]).approvalNeeded).toBe(false)
    state.accounts[C].allowance = parseEther('19')
    expect(checkReceipt(state, C, [16n, 18n]).approvalNeeded).toBe(true)
  })

  it('takes no deposit from the owner and still refunds the sender', () => {
    const check = checkReceipt(midDemoState(), A, [20n])
    expect(check).toEqual({
      count: 1,
      deposit: 0n,
      refunds: parseEther('10'),
      approvalNeeded: false,
      problem: null,
    })
  })

  it('has no refund when the sender is the owner', () => {
    const state = initialState()
    state.transfers = [transfer(1, 1, A, B, 'S1', TransferStatus.Pending)]
    state.pallets[0] = pallet(1, A, PalletStatus.InTransfer)
    const check = checkReceipt(state, B, [1n])
    expect(check.deposit).toBe(parseEther('10'))
    expect(check.refunds).toBe(0n)
  })

  it('reports an insufficient balance before anything is sent', () => {
    const state = midDemoState()
    state.accounts[C].balance = parseEther('15')
    expect(checkReceipt(state, C, [16n, 18n]).problem).toBe(
      'The wallet holds 15 CPT, but a deposit of 20 CPT is needed for 2 pallets.',
    )
    // One pallet is still affordable.
    expect(checkReceipt(state, C, [16n]).problem).toBeNull()
  })

  it('rejects an empty selection', () => {
    expect(checkReceipt(midDemoState(), C, []).problem).toBe(
      'Select at least one received pallet.',
    )
  })

  it('rejects a transfer addressed to another organisation', () => {
    // Wrong destination: transfer 20 is addressed to A, not C.
    expect(checkReceipt(midDemoState(), C, [20n]).problem).toBe(
      'Transfer 20 (pallet 9) is addressed to another organisation.',
    )
    expect(checkReceipt(midDemoState(), RESOLVER, [16n]).problem).toMatch(
      /addressed to another organisation/,
    )
  })

  it('rejects transfers that are not pending', () => {
    const state = midDemoState()
    expect(checkReceipt(state, C, [17n]).problem).toBe(
      'Transfer 17 (pallet 7) is disputed, not pending.',
    )
    expect(checkReceipt(state, C, [19n]).problem).toBe(
      'Transfer 19 (pallet 10) is cancelled, not pending.',
    )
    expect(checkReceipt(state, C, [11n]).problem).toBe(
      'Transfer 11 (pallet 1) is accepted, not pending.',
    )
    expect(checkReceipt(state, C, [99n]).problem).toBe('Transfer 99 does not exist.')
  })
})
