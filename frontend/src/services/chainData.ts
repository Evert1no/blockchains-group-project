import type { Address } from 'viem'

import { escrowAbi, tokenAbi } from '../generated/abi'
import type { Dispute, Pallet, Transfer } from '../types/contracts'
import { DEMO_ACCOUNTS, publicClient } from './chain'
import type { Deployment } from './deployment'

export interface Organisation {
  address: Address
  name: string
}

export interface AccountState {
  /** Wallet balance of test tokens. */
  balance: bigint
  /** Deposits the escrow contract holds for this account. */
  locked: bigint
  /** How much the escrow contract may still pull from this account. */
  allowance: bigint
  isAdmin: boolean
  isResolver: boolean
  isOrganisation: boolean
}

/** Everything the screens show that comes from the chain, read at one block. */
export interface ChainData {
  blockNumber: bigint
  depositAmount: bigint
  totalLocked: bigint
  escrowBalance: bigint
  organisations: Organisation[]
  pallets: Pallet[]
  transfers: Transfer[]
  disputes: Dispute[]
  /** Keyed by the demo account's address. */
  accounts: Record<Address, AccountState>
}

const idsUpTo = (count: bigint) =>
  Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1))

/**
 * Reads the full state from the contracts. There is no backend or indexer:
 * lists are built from `getPalletIds`, `transferCount` and `disputeCount`.
 * All reads are pinned to one block so that the result is consistent.
 */
export async function loadChainData(deployment: Deployment): Promise<ChainData> {
  // viem caches the block number for a polling interval by default. Ask for
  // a fresh one, or a refresh right after a transaction would show old state.
  const blockNumber = await publicClient.getBlockNumber({ cacheTime: 0 })
  const escrow = { address: deployment.escrow, abi: escrowAbi, blockNumber } as const
  const token = { address: deployment.token, abi: tokenAbi, blockNumber } as const
  const read = publicClient.readContract

  const [
    depositAmount,
    totalLocked,
    escrowBalance,
    [orgAddresses, orgNames],
    palletIds,
    transferCount,
    disputeCount,
    adminRole,
    resolverRole,
  ] = await Promise.all([
    read({ ...escrow, functionName: 'DEPOSIT_AMOUNT' }),
    read({ ...escrow, functionName: 'totalLocked' }),
    read({ ...token, functionName: 'balanceOf', args: [deployment.escrow] }),
    read({ ...escrow, functionName: 'getOrganisations' }),
    read({ ...escrow, functionName: 'getPalletIds' }),
    read({ ...escrow, functionName: 'transferCount' }),
    read({ ...escrow, functionName: 'disputeCount' }),
    read({ ...escrow, functionName: 'DEFAULT_ADMIN_ROLE' }),
    read({ ...escrow, functionName: 'RESOLVER_ROLE' }),
  ])

  const [pallets, transfers, disputes, accountStates] = await Promise.all([
    Promise.all(
      palletIds.map((id) => read({ ...escrow, functionName: 'getPallet', args: [id] })),
    ),
    Promise.all(
      idsUpTo(transferCount).map((id) =>
        read({ ...escrow, functionName: 'getTransfer', args: [id] }),
      ),
    ),
    Promise.all(
      idsUpTo(disputeCount).map((id) =>
        read({ ...escrow, functionName: 'getDispute', args: [id] }),
      ),
    ),
    Promise.all(
      DEMO_ACCOUNTS.map(async ({ address }): Promise<[Address, AccountState]> => {
        const [balance, locked, allowance, isAdmin, isResolver, isOrganisation] =
          await Promise.all([
            read({ ...token, functionName: 'balanceOf', args: [address] }),
            read({ ...escrow, functionName: 'lockedBy', args: [address] }),
            read({ ...token, functionName: 'allowance', args: [address, deployment.escrow] }),
            read({ ...escrow, functionName: 'hasRole', args: [adminRole, address] }),
            read({ ...escrow, functionName: 'hasRole', args: [resolverRole, address] }),
            read({ ...escrow, functionName: 'isOrganisation', args: [address] }),
          ])
        return [address, { balance, locked, allowance, isAdmin, isResolver, isOrganisation }]
      }),
    ),
  ])

  return {
    blockNumber,
    depositAmount,
    totalLocked,
    escrowBalance,
    organisations: orgAddresses.map((address, i) => ({ address, name: orgNames[i] })),
    pallets: pallets as Pallet[],
    transfers: transfers as Transfer[],
    disputes: disputes as Dispute[],
    accounts: Object.fromEntries(accountStates),
  }
}
