import { keccak256, parseEther, zeroHash, type Address, type Hex } from 'viem'

import {
  DisputeStatus,
  Outcome,
  TransferStatus,
  type Dispute,
  type Pallet,
  type Transfer,
} from '../types/contracts'
import type { ChainData } from './chainData'
import { formatTokens, shipmentLabel } from './format'
import { palletById, sameAddress } from './selectors'

export const DISPUTE_REASON_LABELS = ['Missing', 'Damaged'] as const
export const DISPUTE_STATUS_LABELS = ['Open', 'Resolved'] as const
export const OUTCOME_LABELS = ['Return to sender', 'Reopen', 'Forfeit to owner'] as const

export interface DisputeView {
  dispute: Dispute
  transfer: Transfer
  pallet: Pallet
  shipment: string
  lockedDeposit: bigint
  depositor: Address | null
  hasEvidence: boolean
}

export function viewDispute(data: ChainData, dispute: Dispute): DisputeView | undefined {
  const transfer = data.transfers.find((item) => item.id === dispute.transferId)
  const pallet = palletById(data, dispute.palletId)
  if (transfer === undefined || pallet === undefined) return undefined
  return {
    dispute,
    transfer,
    pallet,
    shipment: shipmentLabel(transfer.shipmentId),
    lockedDeposit: pallet.depositAmount,
    depositor: pallet.depositAmount > 0n ? pallet.depositor : null,
    hasEvidence: dispute.evidenceHash !== zeroHash,
  }
}

export function disputesFor(data: ChainData, org?: Address): DisputeView[] {
  return data.disputes
    .map((dispute) => viewDispute(data, dispute))
    .filter((view): view is DisputeView => view !== undefined)
    .filter(
      (view) =>
        org === undefined ||
        sameAddress(view.dispute.reporter, org) ||
        sameAddress(view.transfer.sender, org) ||
        sameAddress(view.pallet.owner, org),
    )
    .sort((a, b) => (a.dispute.id < b.dispute.id ? 1 : -1))
}

export const isOpen = (view: DisputeView) => view.dispute.status === DisputeStatus.Open

export function reportableTransfers(data: ChainData, org: Address): Transfer[] {
  return data.transfers.filter(
    (transfer) =>
      transfer.status === TransferStatus.Pending && sameAddress(transfer.receiver, org),
  )
}

// --------------------------------------------------------------- Evidence

export function hashEvidence(bytes: Uint8Array): Hex {
  return keccak256(bytes)
}

export function evidenceMatches(fileHash: Hex, evidenceHash: Hex): boolean {
  return evidenceHash !== zeroHash && fileHash.toLowerCase() === evidenceHash.toLowerCase()
}

// ------------------------------------------------------------- Resolution

export type AmountResult =
  | { ok: true; amount: bigint }
  | { ok: false; error: string }

export function parseForfeitAmount(input: string, locked: bigint): AmountResult {
  const text = input.trim()
  if (!/^\d+(\.\d{1,18})?$/.test(text)) {
    return { ok: false, error: 'Enter an amount in tokens, for example 10 or 2.5.' }
  }
  const amount = parseEther(text)
  if (amount > locked) {
    return {
      ok: false,
      error:
        locked === 0n
          ? 'No deposit is locked on this pallet, so the amount must be 0.'
          : `The amount cannot be more than the ${formatTokens(locked)} locked on this pallet.`,
    }
  }
  return { ok: true, amount }
}

export function outcomeEffects(
  view: DisputeView,
  outcome: Outcome,
  amountToOwner: bigint,
  nameOf: (address: Address) => string,
): string[] {
  const pallet = `Pallet ${view.pallet.id}`
  const sender = nameOf(view.transfer.sender)
  const receiver = nameOf(view.transfer.receiver)
  const owner = nameOf(view.pallet.owner)
  const senderIsOwner = sameAddress(view.transfer.sender, view.pallet.owner)

  if (outcome === Outcome.ReturnToSender) {
    return [
      `The transfer is cancelled. ${pallet} stays in the custody of ${sender}.`,
      view.lockedDeposit > 0n
        ? `${sender}'s deposit of ${formatTokens(view.lockedDeposit)} stays locked. No tokens move.`
        : 'No deposit is locked on this pallet. No tokens move.',
      `${sender} can send the pallet again with a new transfer.`,
    ]
  }

  if (outcome === Outcome.Reopen) {
    return [
      `The transfer is pending again. ${pallet} stays in the custody of ${sender} for now.`,
      senderIsOwner
        ? `${receiver} can then accept it normally, providing its own deposit.`
        : sameAddress(view.transfer.receiver, view.pallet.owner)
          ? `${receiver} can then accept it normally. As the owner it provides no deposit, and ${sender}'s deposit is refunded.`
          : `${receiver} can then accept it normally, providing its own deposit; ${sender}'s deposit is refunded at that moment.`,
      'No tokens move now.',
    ]
  }

  const refund = view.lockedDeposit - amountToOwner
  const effects = [
    `${pallet} is retired: it returns to ${owner} as custodian and can never be transferred again.`,
  ]
  if (view.lockedDeposit === 0n) {
    effects.push('No deposit is locked on this pallet, so no tokens move.')
  } else {
    effects.push(
      amountToOwner > 0n
        ? `${owner} is paid ${formatTokens(amountToOwner)} from ${sender}'s deposit.`
        : `${owner} is paid nothing.`,
    )
    effects.push(
      refund > 0n
        ? `${sender} is refunded the remaining ${formatTokens(refund)}.`
        : `${sender} is refunded nothing.`,
    )
  }
  effects.push(`The transfer is cancelled. ${receiver} is not charged; it never deposited for this pallet.`)
  return effects
}
