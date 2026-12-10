import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  type Abi,
} from 'viem'

import { escrowAbi, tokenAbi } from '../generated/abi'
import { accountByAddress } from './chain'
import { formatTokens } from './format'

export interface Revert {
  name: string
  args: readonly unknown[]
}

const TRANSFER_STATUS = ['pending', 'accepted', 'cancelled', 'disputed']
const PALLET_STATUS = ['at its owner', 'held', 'in transfer', 'disputed', 'retired']

const who = (address: unknown) =>
  typeof address === 'string'
    ? (accountByAddress(address as `0x${string}`)?.role ?? address)
    : 'This account'

const tokens = (amount: unknown) =>
  typeof amount === 'bigint' ? formatTokens(amount) : String(amount)

/** One sentence per contract error, in the user's terms. */
const MESSAGES: Record<string, (args: readonly unknown[]) => string> = {
  // Escrow
  ZeroAddress: () => 'The zero address cannot be registered.',
  OrganisationAlreadyRegistered: () => 'This organisation is already registered.',
  NotRegisteredOrganisation: ([account]) =>
    `${who(account)} is not a registered organisation.`,
  InvalidPalletId: () => 'Pallet ID 0 is not allowed.',
  PalletAlreadyRegistered: ([id]) => `Pallet ${id} is already registered.`,
  PalletNotFound: ([id]) => `Pallet ${id} does not exist.`,
  NotCustodian: ([id, caller]) =>
    `${who(caller)} is not the current custodian of pallet ${id}, so it cannot send it.`,
  PalletNotTransferable: ([id, status]) =>
    `Pallet ${id} cannot be sent because it is ${PALLET_STATUS[Number(status)] ?? 'unavailable'}.`,
  InvalidReceiver: () => 'A pallet cannot be sent to the organisation that already holds it.',
  InvalidShipmentId: () => 'A shipment label is required.',
  TransferNotFound: ([id]) => `Transfer ${id} does not exist.`,
  NotReceiver: ([id, caller]) =>
    `Transfer ${id} is addressed to another organisation. ${who(caller)} cannot accept or dispute it.`,
  NotSender: ([id, caller]) =>
    `${who(caller)} did not create transfer ${id}, so it cannot cancel it.`,
  TransferNotPending: ([id, status]) =>
    `Transfer ${id} is ${TRANSFER_STATUS[Number(status)] ?? 'closed'}, not pending.`,
  EmptyBatch: () => 'No transfers were selected.',
  DisputeNotFound: ([id]) => `Dispute ${id} does not exist.`,
  DisputeNotOpen: ([id]) => `Dispute ${id} has already been resolved.`,
  UnexpectedAmount: () => 'An amount can only be given with the outcome "Forfeit to owner".',
  AmountExceedsDeposit: ([amount, locked]) =>
    `The amount (${tokens(amount)}) is more than the deposit locked on this pallet (${tokens(locked)}).`,
  // OpenZeppelin
  AccessControlUnauthorizedAccount: ([account]) =>
    `${who(account)} does not have the role required for this action.`,
  ERC20InsufficientAllowance: ([, allowance, needed]) =>
    `The escrow contract is approved for ${tokens(allowance)} but needs ${tokens(needed)}. Approve the deposit first.`,
  ERC20InsufficientBalance: ([, balance, needed]) =>
    `The wallet holds ${tokens(balance)} but ${tokens(needed)} are needed for the deposit.`,
  ReentrancyGuardReentrantCall: () => 'The contract rejected a re-entrant call.',
}

/** The sentence shown for a contract error, or undefined for an unknown one. */
export function revertMessage(revert: Revert): string | undefined {
  return MESSAGES[revert.name]?.(revert.args)
}

/** Finds the contract error inside a viem error, decoding token errors too. */
export function decodeRevert(error: unknown): Revert | undefined {
  if (!(error instanceof BaseError)) return undefined
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError)
  if (!(reverted instanceof ContractFunctionRevertedError)) return undefined

  if (reverted.data?.errorName !== undefined) {
    return { name: reverted.data.errorName, args: reverted.data.args ?? [] }
  }
  if (reverted.raw !== undefined) {
    // An error raised by the other contract is not in the ABI of the call.
    for (const abi of [escrowAbi, tokenAbi] as Abi[]) {
      try {
        const decoded = decodeErrorResult({ abi, data: reverted.raw })
        return { name: decoded.errorName, args: decoded.args ?? [] }
      } catch {
        // Try the next ABI.
      }
    }
  }
  return undefined
}

/** A message a user can act on, for any error thrown while reading or sending. */
export function describeError(error: unknown): string {
  const revert = decodeRevert(error)
  if (revert !== undefined) {
    return revertMessage(revert) ?? `The contract rejected the transaction (${revert.name}).`
  }
  if (error instanceof BaseError) {
    if (/fetch|network|connect|ECONNREFUSED/i.test(error.message)) {
      return 'The local chain is not reachable. Check that `npm run node` is still running.'
    }
    return error.shortMessage
  }
  return error instanceof Error ? error.message : String(error)
}
