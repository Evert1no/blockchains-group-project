// Hand-built contract state for tests that need no running chain.

import { parseEther, stringToHex, zeroAddress, type Address } from 'viem'

import { DEMO_ACCOUNTS } from '../services/chain'
import type { AccountState, ChainData } from '../services/chainData'
import type { Deployment } from '../services/deployment'
import {
  DisputeReason,
  DisputeStatus,
  Outcome,
  PalletStatus,
  TransferStatus,
  type Dispute,
  type Pallet,
  type Transfer,
} from '../types/contracts'

export const [ADMIN, A, B, C, RESOLVER] = DEMO_ACCOUNTS.map((account) => account.address)

export const DEPOSIT = parseEther('10')
const tokens = (amount: number) => parseEther(String(amount))

export const DEPLOYMENT: Deployment = {
  chainId: 31337,
  token: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  escrow: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
  seededAtBlock: '19',
  deploymentId: '0x2759abb092a9a5c3cbdf7005a30a33f61f0784bbc21b3fe842e6d284f48556d8',
}

export function pallet(
  id: number,
  custodian: Address,
  status: PalletStatus,
  depositor: Address = zeroAddress,
): Pallet {
  return {
    id: BigInt(id),
    packagingType: 'EPAL 1 Euro pallet (1200 x 800 mm)',
    owner: A,
    custodian,
    status,
    depositor,
    depositAmount: depositor === zeroAddress ? 0n : DEPOSIT,
  }
}

export function transfer(
  id: number,
  palletId: number,
  sender: Address,
  receiver: Address,
  label: string,
  status: TransferStatus,
): Transfer {
  return {
    id: BigInt(id),
    palletId: BigInt(palletId),
    sender,
    receiver,
    shipmentId: stringToHex(label, { size: 32 }),
    status,
    createdAt: 1_796_000_000n + BigInt(id),
  }
}

function account(
  balance: number,
  locked: number,
  role: 'admin' | 'resolver' | 'organisation',
): AccountState {
  return {
    balance: tokens(balance),
    locked: tokens(locked),
    allowance: 0n,
    isAdmin: role === 'admin',
    isResolver: role === 'resolver',
    isOrganisation: role === 'organisation',
  }
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

export function initialState(): ChainData {
  return {
    blockNumber: 19n,
    depositAmount: DEPOSIT,
    totalLocked: 0n,
    escrowBalance: 0n,
    organisations: [
      { address: A, name: 'Supplier A' },
      { address: B, name: 'Retailer B' },
      { address: C, name: 'Warehouse C' },
    ],
    pallets: range(1, 10).map((id) => pallet(id, A, PalletStatus.AtOwner)),
    transfers: [],
    disputes: [],
    accounts: {
      [ADMIN]: account(0, 0, 'admin'),
      [A]: account(100, 0, 'organisation'),
      [B]: account(200, 0, 'organisation'),
      [C]: account(200, 0, 'organisation'),
      [RESOLVER]: account(0, 0, 'resolver'),
    },
  }
}

export function midDemoState(): ChainData {
  const state = initialState()
  state.blockNumber = 60n

  state.pallets = [
    ...range(1, 5).map((id) => pallet(id, C, PalletStatus.Held, C)),
    pallet(6, B, PalletStatus.InTransfer, B),
    pallet(7, B, PalletStatus.Disputed, B),
    pallet(8, B, PalletStatus.InTransfer, B),
    pallet(9, B, PalletStatus.InTransfer, B),
    pallet(10, B, PalletStatus.Held, B),
  ]

  state.transfers = [
    ...range(1, 10).map((id) => transfer(id, id, A, B, 'S1', TransferStatus.Accepted)),
    ...range(1, 5).map((id) => transfer(10 + id, id, B, C, 'S2', TransferStatus.Accepted)),
    transfer(16, 6, B, C, 'S3', TransferStatus.Pending),
    transfer(17, 7, B, C, 'S3', TransferStatus.Disputed),
    transfer(18, 8, B, C, 'S3', TransferStatus.Pending),
    transfer(19, 10, B, C, 'S9', TransferStatus.Cancelled),
    transfer(20, 9, B, A, 'S4', TransferStatus.Pending),
  ]

  const dispute: Dispute = {
    id: 1n,
    palletId: 7n,
    transferId: 17n,
    reporter: C,
    reason: DisputeReason.Damaged,
    evidenceHash: '0x8c1f000000000000000000000000000000000000000000000000000000000a90',
    status: DisputeStatus.Open,
    outcome: Outcome.ReturnToSender,
    amountToOwner: 0n,
  }
  state.disputes = [dispute]

  state.totalLocked = tokens(100)
  state.escrowBalance = tokens(100)
  state.accounts[B] = { ...state.accounts[B], balance: tokens(150), locked: tokens(50) }
  state.accounts[C] = { ...state.accounts[C], balance: tokens(150), locked: tokens(50) }
  return state
}
