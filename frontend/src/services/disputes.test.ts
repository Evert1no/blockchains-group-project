import { describe, expect, it } from 'vitest'
import { keccak256, parseEther, toHex, zeroHash } from 'viem'

import { A, B, C, initialState, midDemoState, pallet, transfer } from '../testing/fixture'
import {
  DisputeReason,
  DisputeStatus,
  Outcome,
  PalletStatus,
  TransferStatus,
  type Dispute,
} from '../types/contracts'
import { accountByAddress } from './chain'
import {
  disputesFor,
  evidenceMatches,
  hashEvidence,
  isOpen,
  outcomeEffects,
  parseForfeitAmount,
  reportableTransfers,
  viewDispute,
} from './disputes'

const nameOf = (address: `0x${string}`) => accountByAddress(address)?.role ?? address
const tokens = (amount: number) => parseEther(String(amount))

function withOwnerDispute() {
  const state = midDemoState()
  state.pallets.push(pallet(11, A, PalletStatus.Disputed))
  state.transfers.push(transfer(21, 11, A, B, 'S5', TransferStatus.Disputed))
  const dispute: Dispute = {
    id: 2n,
    palletId: 11n,
    transferId: 21n,
    reporter: B,
    reason: DisputeReason.Missing,
    evidenceHash: zeroHash,
    status: DisputeStatus.Open,
    outcome: Outcome.ReturnToSender,
    amountToOwner: 0n,
  }
  state.disputes.push(dispute)
  return state
}

describe('dispute views', () => {
  it('joins a dispute with its transfer, pallet and frozen deposit', () => {
    const state = midDemoState()
    const view = viewDispute(state, state.disputes[0])!
    expect(view.pallet.id).toBe(7n)
    expect(view.transfer.id).toBe(17n)
    expect(view.shipment).toBe('S3')
    expect(view.lockedDeposit).toBe(tokens(10))
    expect(view.depositor).toBe(B)
    expect(view.hasEvidence).toBe(true)
    expect(isOpen(view)).toBe(true)
  })

  it('shows no frozen deposit when the sender is the owner', () => {
    const state = withOwnerDispute()
    const view = viewDispute(state, state.disputes[1])!
    expect(view.lockedDeposit).toBe(0n)
    expect(view.depositor).toBeNull()
    expect(view.hasEvidence).toBe(false)
  })

  it('shows each organisation the disputes it is involved in, newest first', () => {
    const state = withOwnerDispute()
    const ids = (org?: `0x${string}`) => disputesFor(state, org).map((v) => v.dispute.id)
    expect(ids(A)).toEqual([2n, 1n])
    expect(ids(B)).toEqual([2n, 1n])
    expect(ids(C)).toEqual([1n])
    expect(ids()).toEqual([2n, 1n])
    expect(disputesFor(initialState())).toEqual([])
  })

  it('lists the pending transfers an organisation may report', () => {
    const state = midDemoState()
    // S3 to C: 6 and 8 are pending, 7 is already disputed.
    expect(reportableTransfers(state, C).map((t) => t.id)).toEqual([16n, 18n])
    expect(reportableTransfers(state, A).map((t) => t.id)).toEqual([20n])
    // The sender cannot report its own shipment.
    expect(reportableTransfers(state, B)).toEqual([])
  })
})

describe('evidence', () => {
  const photo = new TextEncoder().encode('photo of pallet 7: two broken deck boards')

  it('hashes file bytes with keccak256, as the contract tests do', () => {
    expect(hashEvidence(photo)).toBe(
      keccak256(toHex('photo of pallet 7: two broken deck boards')),
    )
    expect(hashEvidence(photo)).toMatch(/^0x[0-9a-f]{64}$/)
  })

  it('matches the same file and rejects a changed one', () => {
    const recorded = hashEvidence(photo)
    expect(evidenceMatches(hashEvidence(photo), recorded)).toBe(true)
    expect(evidenceMatches(recorded.toUpperCase().replace('0X', '0x') as `0x${string}`, recorded)).toBe(true)

    const edited = new TextEncoder().encode('photo of pallet 7: two broken deck boards.')
    expect(evidenceMatches(hashEvidence(edited), recorded)).toBe(false)
    expect(evidenceMatches(hashEvidence(new Uint8Array()), recorded)).toBe(false)
  })

  it('never matches when the dispute has no evidence', () => {
    expect(evidenceMatches(zeroHash, zeroHash)).toBe(false)
    expect(evidenceMatches(hashEvidence(photo), zeroHash)).toBe(false)
  })
})

describe('parseForfeitAmount', () => {
  it('accepts amounts from 0 to the locked deposit', () => {
    expect(parseForfeitAmount('10', tokens(10))).toEqual({ ok: true, amount: tokens(10) })
    expect(parseForfeitAmount('0', tokens(10))).toEqual({ ok: true, amount: 0n })
    expect(parseForfeitAmount(' 4 ', tokens(10))).toEqual({ ok: true, amount: tokens(4) })
    expect(parseForfeitAmount('2.5', tokens(10))).toEqual({ ok: true, amount: parseEther('2.5') })
    expect(parseForfeitAmount('10.000000000000000000', tokens(10))).toEqual({
      ok: true,
      amount: tokens(10),
    })
  })

  it('rejects an amount above the locked deposit', () => {
    expect(parseForfeitAmount('11', tokens(10))).toEqual({
      ok: false,
      error: 'The amount cannot be more than the 10 CPT locked on this pallet.',
    })
    expect(parseForfeitAmount('10.000000000000000001', tokens(10))).toMatchObject({ ok: false })
  })

  it('allows only 0 when no deposit is locked', () => {
    expect(parseForfeitAmount('0', 0n)).toEqual({ ok: true, amount: 0n })
    expect(parseForfeitAmount('1', 0n)).toEqual({
      ok: false,
      error: 'No deposit is locked on this pallet, so the amount must be 0.',
    })
  })

  it('rejects text that is not an amount', () => {
    for (const text of ['', ' ', 'ten', '-1', '1e3', '0x10', '1,5', '1.', '.5', '1.0000000000000000001']) {
      expect(parseForfeitAmount(text, tokens(10)), text).toEqual({
        ok: false,
        error: 'Enter an amount in tokens, for example 10 or 2.5.',
      })
    }
  })
})

describe('outcomeEffects', () => {
  const state = midDemoState()
  const view = viewDispute(state, state.disputes[0])!
  const say = (outcome: Outcome, amount = 0n) => outcomeEffects(view, outcome, amount, nameOf)

  it('describes ReturnToSender: custody and deposit stay with the sender', () => {
    expect(say(Outcome.ReturnToSender)).toEqual([
      'The transfer is cancelled. Pallet 7 stays in the custody of Retailer B.',
      "Retailer B's deposit of 10 CPT stays locked. No tokens move.",
      'Retailer B can send the pallet again with a new transfer.',
    ])
  })

  it('describes Reopen: the receiver can accept normally', () => {
    expect(say(Outcome.Reopen)).toEqual([
      'The transfer is pending again. Pallet 7 stays in the custody of Retailer B for now.',
      "Warehouse C can then accept it normally, providing its own deposit; Retailer B's deposit is refunded at that moment.",
      'No tokens move now.',
    ])
  })

  it('describes a full forfeit: owner paid, pallet retired, receiver not charged', () => {
    expect(say(Outcome.ForfeitToOwner, tokens(10))).toEqual([
      'Pallet 7 is retired: it returns to Supplier A as custodian and can never be transferred again.',
      "Supplier A is paid 10 CPT from Retailer B's deposit.",
      'Retailer B is refunded nothing.',
      'The transfer is cancelled. Warehouse C is not charged; it never deposited for this pallet.',
    ])
  })

  it('describes a partial forfeit: the remainder is refunded', () => {
    const lines = say(Outcome.ForfeitToOwner, tokens(4))
    expect(lines[1]).toBe("Supplier A is paid 4 CPT from Retailer B's deposit.")
    expect(lines[2]).toBe('Retailer B is refunded the remaining 6 CPT.')
  })

  it('describes a forfeit of 0: everything is refunded', () => {
    const lines = say(Outcome.ForfeitToOwner, 0n)
    expect(lines[1]).toBe('Supplier A is paid nothing.')
    expect(lines[2]).toBe('Retailer B is refunded the remaining 10 CPT.')
  })

  it('describes the outcomes when the sender is the owner and nothing is locked', () => {
    const ownerState = withOwnerDispute()
    const ownerView = viewDispute(ownerState, ownerState.disputes[1])!
    const lines = (outcome: Outcome) => outcomeEffects(ownerView, outcome, 0n, nameOf)

    expect(lines(Outcome.ReturnToSender)[1]).toBe(
      'No deposit is locked on this pallet. No tokens move.',
    )
    expect(lines(Outcome.Reopen)[1]).toBe(
      'Retailer B can then accept it normally, providing its own deposit.',
    )
    expect(lines(Outcome.ForfeitToOwner)).toEqual([
      'Pallet 11 is retired: it returns to Supplier A as custodian and can never be transferred again.',
      'No deposit is locked on this pallet, so no tokens move.',
      'The transfer is cancelled. Retailer B is not charged; it never deposited for this pallet.',
    ])
  })

  it('describes Reopen when the receiver is the owner', () => {
    const returning = midDemoState()
    returning.pallets[8] = pallet(9, B, PalletStatus.Disputed, B)
    returning.transfers[19] = transfer(20, 9, B, A, 'S4', TransferStatus.Disputed)
    returning.disputes.push({ ...returning.disputes[0], id: 2n, palletId: 9n, transferId: 20n, reporter: A })
    const returnView = viewDispute(returning, returning.disputes[1])!
    expect(outcomeEffects(returnView, Outcome.Reopen, 0n, nameOf)[1]).toBe(
      "Supplier A can then accept it normally. As the owner it provides no deposit, and Retailer B's deposit is refunded.",
    )
  })
})
