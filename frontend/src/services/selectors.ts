// Pure functions that derive what the screens show from the contract state.

import type { Address, Hex } from 'viem'

import {
  PalletStatus,
  TransferStatus,
  type Pallet,
  type Transfer,
} from '../types/contracts'
import type { ChainData } from './chainData'
import { formatTokens, shipmentLabel } from './format'

export const PALLET_STATUS_LABELS = [
  'At owner',
  'Held',
  'In transfer',
  'Disputed',
  'Retired',
] as const

export const TRANSFER_STATUS_LABELS = [
  'Pending',
  'Accepted',
  'Cancelled',
  'Disputed',
] as const

export const sameAddress = (a: Address, b: Address) =>
  a.toLowerCase() === b.toLowerCase()

export function formatIdRanges(ids: readonly bigint[]): string {
  if (ids.length === 0) return 'none'
  const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const parts: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1n) j++
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`)
    i = j + 1
  }
  return parts.join(', ')
}

// ---------------------------------------------------------------- Pallets

export function palletById(data: ChainData, id: bigint): Pallet | undefined {
  return data.pallets.find((pallet) => pallet.id === id)
}

export function heldPallets(data: ChainData, org: Address): Pallet[] {
  return data.pallets.filter(
    (pallet) =>
      sameAddress(pallet.custodian, org) && pallet.status !== PalletStatus.Retired,
  )
}

export function retiredPallets(data: ChainData, org: Address): Pallet[] {
  return data.pallets.filter(
    (pallet) =>
      sameAddress(pallet.custodian, org) && pallet.status === PalletStatus.Retired,
  )
}

export function sendablePallets(data: ChainData, org: Address): Pallet[] {
  return data.pallets.filter(
    (pallet) =>
      sameAddress(pallet.custodian, org) &&
      (pallet.status === PalletStatus.AtOwner || pallet.status === PalletStatus.Held),
  )
}

// -------------------------------------------------------------- Transfers

export const isActive = (transfer: Transfer) =>
  transfer.status === TransferStatus.Pending ||
  transfer.status === TransferStatus.Disputed

export function activeTransferOf(data: ChainData, palletId: bigint): Transfer | undefined {
  return data.transfers.find(
    (transfer) => transfer.palletId === palletId && isActive(transfer),
  )
}

export interface Shipment {
  key: string
  shipmentId: Hex
  label: string
  sender: Address
  receiver: Address
  transfers: Transfer[]
}

export function groupShipments(transfers: readonly Transfer[]): Shipment[] {
  const groups = new Map<string, Shipment>()
  for (const transfer of transfers) {
    const key = [transfer.sender, transfer.receiver, transfer.shipmentId]
      .join('|')
      .toLowerCase()
    let shipment = groups.get(key)
    if (shipment === undefined) {
      shipment = {
        key,
        shipmentId: transfer.shipmentId,
        label: shipmentLabel(transfer.shipmentId),
        sender: transfer.sender,
        receiver: transfer.receiver,
        transfers: [],
      }
      groups.set(key, shipment)
    }
    shipment.transfers.push(transfer)
  }
  return [...groups.values()]
}

export function incomingShipments(data: ChainData, org: Address): Shipment[] {
  return groupShipments(
    data.transfers.filter(
      (transfer) => isActive(transfer) && sameAddress(transfer.receiver, org),
    ),
  )
}

export function outgoingShipments(data: ChainData, org: Address): Shipment[] {
  return groupShipments(
    data.transfers.filter(
      (transfer) => isActive(transfer) && sameAddress(transfer.sender, org),
    ),
  )
}

export function allOpenShipments(data: ChainData): Shipment[] {
  return groupShipments(data.transfers.filter(isActive))
}

export function completedTransfers(data: ChainData, org?: Address): Transfer[] {
  return data.transfers
    .filter(
      (transfer) =>
        !isActive(transfer) &&
        (org === undefined ||
          sameAddress(transfer.sender, org) ||
          sameAddress(transfer.receiver, org)),
    )
    .sort((a, b) => (a.id < b.id ? 1 : -1))
}

export const pendingIn = (shipment: Shipment) =>
  shipment.transfers.filter((transfer) => transfer.status === TransferStatus.Pending)

export const disputedIn = (shipment: Shipment) =>
  shipment.transfers.filter((transfer) => transfer.status === TransferStatus.Disputed)

export function suggestShipmentLabel(data: ChainData): string {
  let highest = 0
  for (const transfer of data.transfers) {
    const match = /^S(\d+)$/.exec(shipmentLabel(transfer.shipmentId))
    if (match !== null) highest = Math.max(highest, Number(match[1]))
  }
  return `S${highest + 1}`
}

export function isLabelReused(
  data: ChainData,
  sender: Address,
  receiver: Address,
  label: string,
): boolean {
  return data.transfers.some(
    (transfer) =>
      sameAddress(transfer.sender, sender) &&
      sameAddress(transfer.receiver, receiver) &&
      shipmentLabel(transfer.shipmentId) === label.trim(),
  )
}

// ---------------------------------------------------------------- Receipt

export interface ReceiptCheck {
  count: number
  deposit: bigint
  refunds: bigint
  approvalNeeded: boolean
  problem: string | null
}

export function checkReceipt(
  data: ChainData,
  receiver: Address,
  transferIds: readonly bigint[],
): ReceiptCheck {
  const result: ReceiptCheck = {
    count: transferIds.length,
    deposit: 0n,
    refunds: 0n,
    approvalNeeded: false,
    problem: null,
  }
  if (transferIds.length === 0) {
    result.problem = 'Select at least one received pallet.'
    return result
  }

  for (const transferId of transferIds) {
    const transfer = data.transfers.find((item) => item.id === transferId)
    const pallet = transfer && palletById(data, transfer.palletId)
    if (transfer === undefined || pallet === undefined) {
      result.problem = `Transfer ${transferId} does not exist.`
      return result
    }
    if (!sameAddress(transfer.receiver, receiver)) {
      result.problem = `Transfer ${transferId} (pallet ${transfer.palletId}) is addressed to another organisation.`
      return result
    }
    if (transfer.status !== TransferStatus.Pending) {
      result.problem = `Transfer ${transferId} (pallet ${transfer.palletId}) is ${TRANSFER_STATUS_LABELS[transfer.status].toLowerCase()}, not pending.`
      return result
    }
    if (!sameAddress(pallet.owner, receiver)) result.deposit += data.depositAmount
    result.refunds += pallet.depositAmount
  }

  const account = data.accounts[receiver]
  const balance = account?.balance ?? 0n
  const allowance = account?.allowance ?? 0n
  if (balance < result.deposit) {
    result.problem = `The wallet holds ${formatTokens(balance)}, but a deposit of ${formatTokens(result.deposit)} is needed for ${result.count} ${result.count === 1 ? 'pallet' : 'pallets'}.`
    return result
  }
  result.approvalNeeded = allowance < result.deposit
  return result
}
