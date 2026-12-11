import type { Address, Hash, Hex } from 'viem'
import { zeroHash } from 'viem'

import { escrowAbi } from '../generated/abi'
import { publicClient } from './chain'
import type { Deployment } from './deployment'
import { DISPUTE_REASON_LABELS, OUTCOME_LABELS } from './disputes'
import { formatTokens, shipmentLabel } from './format'
import { Outcome } from '../types/contracts'

export type PalletEvent =
  | { name: 'PalletRegistered'; owner: Address }
  | {
      name: 'TransferCreated'
      transferId: bigint
      sender: Address
      receiver: Address
      shipmentId: Hex
    }
  | {
      name: 'TransferAccepted'
      transferId: bigint
      receiver: Address
      depositTaken: bigint
      refundedTo: Address
      refundPaid: bigint
    }
  | { name: 'TransferCancelled'; transferId: bigint; sender: Address }
  | {
      name: 'DisputeOpened'
      disputeId: bigint
      transferId: bigint
      reporter: Address
      reason: number
      evidenceHash: Hex
    }
  | {
      name: 'DisputeResolved'
      disputeId: bigint
      transferId: bigint
      outcome: number
      amountToOwner: bigint
      amountRefunded: bigint
    }

export interface HistoryEntry {
  event: PalletEvent
  blockNumber: bigint
  logIndex: number
  transactionHash: Hash
  timestamp: bigint
}

const EVENT_NAMES = [
  'PalletRegistered',
  'TransferCreated',
  'TransferAccepted',
  'TransferCancelled',
  'DisputeOpened',
  'DisputeResolved',
] as const

export async function loadPalletHistory(
  deployment: Deployment,
  palletId: bigint,
): Promise<HistoryEntry[]> {
  const logs = (
    await Promise.all(
      EVENT_NAMES.map((eventName) =>
        publicClient.getContractEvents({
          address: deployment.escrow,
          abi: escrowAbi,
          eventName,
          args: { palletId },
          fromBlock: 0n,
          toBlock: 'latest',
        }),
      ),
    )
  ).flat()

  const blockNumbers = [...new Set(logs.map((log) => log.blockNumber))]
  const timestamps = new Map(
    await Promise.all(
      blockNumbers.map(
        async (blockNumber) =>
          [blockNumber, (await publicClient.getBlock({ blockNumber })).timestamp] as const,
      ),
    ),
  )

  return logs
    .map((log) => ({
      event: { name: log.eventName, ...log.args } as unknown as PalletEvent,
      blockNumber: log.blockNumber,
      logIndex: log.logIndex,
      transactionHash: log.transactionHash,
      timestamp: timestamps.get(log.blockNumber) ?? 0n,
    }))
    .sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? a.logIndex - b.logIndex
        : a.blockNumber < b.blockNumber
          ? -1
          : 1,
    )
}

type NameOf = (address: Address) => string

export function describeEvent(event: PalletEvent, nameOf: NameOf): string {
  switch (event.name) {
    case 'PalletRegistered':
      return `Registered by ${nameOf(event.owner)}, its owner and first custodian.`
    case 'TransferCreated':
      return `${nameOf(event.sender)} dispatched it to ${nameOf(event.receiver)} as shipment ${shipmentLabel(event.shipmentId)} (transfer #${event.transferId}). Custody did not change.`
    case 'TransferAccepted': {
      const deposit =
        event.depositTaken > 0n
          ? `locked a deposit of ${formatTokens(event.depositTaken)}`
          : 'provided no deposit, being the owner'
      const refund =
        event.refundPaid > 0n
          ? ` ${nameOf(event.refundedTo)} was refunded ${formatTokens(event.refundPaid)}.`
          : ''
      return `${nameOf(event.receiver)} confirmed receipt (transfer #${event.transferId}), became custodian and ${deposit}.${refund}`
    }
    case 'TransferCancelled':
      return `${nameOf(event.sender)} cancelled transfer #${event.transferId}. Custody did not change.`
    case 'DisputeOpened': {
      const reason = (DISPUTE_REASON_LABELS[event.reason] ?? 'a problem').toLowerCase()
      const evidence =
        event.evidenceHash === zeroHash ? 'No evidence attached' : 'Evidence hash recorded'
      return `${nameOf(event.reporter)} reported it ${reason} instead of accepting transfer #${event.transferId} (dispute #${event.disputeId}). ${evidence}. Any deposit on it was frozen.`
    }
    case 'DisputeResolved': {
      const decided = `The Resolver closed dispute #${event.disputeId} with "${OUTCOME_LABELS[event.outcome] ?? 'an unknown outcome'}"`
      if (event.outcome === Outcome.ReturnToSender) {
        return `${decided}: transfer #${event.transferId} was cancelled and the pallet stayed with the sender.`
      }
      if (event.outcome === Outcome.Reopen) {
        return `${decided}: transfer #${event.transferId} became pending again.`
      }
      return `${decided}: ${formatTokens(event.amountToOwner)} went to the owner, ${formatTokens(event.amountRefunded)} back to the depositor, and the pallet was retired.`
    }
  }
}

export function custodyChain(entries: readonly HistoryEntry[]): Address[] {
  const chain: Address[] = []
  let owner: Address | undefined
  for (const { event } of entries) {
    if (event.name === 'PalletRegistered') {
      owner = event.owner
      chain.push(event.owner)
    } else if (event.name === 'TransferAccepted') {
      chain.push(event.receiver)
    } else if (
      event.name === 'DisputeResolved' &&
      event.outcome === Outcome.ForfeitToOwner &&
      owner !== undefined &&
      chain[chain.length - 1] !== owner
    ) {
      chain.push(owner)
    }
  }
  return chain
}
