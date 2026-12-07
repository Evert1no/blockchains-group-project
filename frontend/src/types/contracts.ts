import type { Address, Hex } from 'viem'

// Mirrors the enums and structs in blockchain/contracts/CircularPackEscrow.sol.
// The numeric values must stay in the same order as the Solidity enums.

export const PalletStatus = {
  AtOwner: 0,
  Held: 1,
  InTransfer: 2,
  Disputed: 3,
  Retired: 4,
} as const
export type PalletStatus = (typeof PalletStatus)[keyof typeof PalletStatus]

export const TransferStatus = {
  Pending: 0,
  Accepted: 1,
  Cancelled: 2,
  Disputed: 3,
} as const
export type TransferStatus = (typeof TransferStatus)[keyof typeof TransferStatus]

export const DisputeReason = {
  Missing: 0,
  Damaged: 1,
} as const
export type DisputeReason = (typeof DisputeReason)[keyof typeof DisputeReason]

export const DisputeStatus = {
  Open: 0,
  Resolved: 1,
} as const
export type DisputeStatus = (typeof DisputeStatus)[keyof typeof DisputeStatus]

export const Outcome = {
  ReturnToSender: 0,
  Reopen: 1,
  ForfeitToOwner: 2,
} as const
export type Outcome = (typeof Outcome)[keyof typeof Outcome]

export interface Pallet {
  id: bigint
  packagingType: string
  owner: Address
  custodian: Address
  status: PalletStatus
  depositor: Address
  depositAmount: bigint
}

export interface Transfer {
  id: bigint
  palletId: bigint
  sender: Address
  receiver: Address
  shipmentId: Hex
  status: TransferStatus
  createdAt: bigint
}

export interface Dispute {
  id: bigint
  palletId: bigint
  transferId: bigint
  reporter: Address
  reason: DisputeReason
  evidenceHash: Hex
  status: DisputeStatus
  outcome: Outcome
  amountToOwner: bigint
}
