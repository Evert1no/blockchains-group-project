import { parseEther, stringToHex, type Address } from 'viem'

import {
  DisputeStatus,
  Outcome,
  PalletStatus,
  TransferStatus,
} from '../types/contracts'
import type { DemoAccount } from './chain'
import type { ChainData } from './chainData'
import { formatTokens } from './format'
import { palletById, sameAddress } from './selectors'

export interface CheatAttempt {
  id: string
  title: string
  why: string
  contract: 'escrow' | 'token'
  functionName: string
  args: readonly unknown[]
  expectedError: string
}

type NameOf = (address: Address) => string

const SHIPMENT = stringToHex('CHEAT', { size: 32 })

export function cheatAttempts(
  data: ChainData,
  account: DemoAccount,
  nameOf: NameOf,
): CheatAttempt[] {
  const me = account.address
  const state = data.accounts[me]
  const attempts: CheatAttempt[] = []
  const pending = data.transfers.filter((transfer) => transfer.status === TransferStatus.Pending)
  const openDisputes = data.disputes.filter((dispute) => dispute.status === DisputeStatus.Open)
  const otherOrganisation = (not: Address) =>
    data.organisations.find((org) => !sameAddress(org.address, not) && !sameAddress(org.address, me))
      ?.address ?? data.organisations.find((org) => !sameAddress(org.address, not))?.address

  // Take a pallet that is on its way to someone else.
  const notMine = pending.find(
    (transfer) => !sameAddress(transfer.receiver, me) && !sameAddress(transfer.sender, me),
  )
  if (notMine !== undefined) {
    attempts.push({
      id: 'accept-other',
      title: `Accept pallet ${notMine.palletId}, which is addressed to ${nameOf(notMine.receiver)}`,
      why: 'Only the intended receiver may accept a transfer.',
      contract: 'escrow',
      functionName: 'acceptTransfer',
      args: [notMine.id],
      expectedError: 'NotReceiver',
    })
  }

  // Accept without having approved a deposit.
  const mineNoDeposit = pending.find((transfer) => {
    const pallet = palletById(data, transfer.palletId)
    return (
      sameAddress(transfer.receiver, me) &&
      pallet !== undefined &&
      !sameAddress(pallet.owner, me) &&
      (state?.allowance ?? 0n) < data.depositAmount
    )
  })
  if (mineNoDeposit !== undefined) {
    attempts.push({
      id: 'accept-no-deposit',
      title: `Accept pallet ${mineNoDeposit.palletId} without providing the ${formatTokens(data.depositAmount)} deposit`,
      why: 'Custody and the deposit change in one transaction. Without the deposit, nothing happens.',
      contract: 'escrow',
      functionName: 'acceptTransfer',
      args: [mineNoDeposit.id],
      expectedError: 'ERC20InsufficientAllowance',
    })
  }

  // Send away a pallet that someone else holds.
  const held = data.pallets.find(
    (pallet) => !sameAddress(pallet.custodian, me) && pallet.status !== PalletStatus.Retired,
  )
  const target = held && otherOrganisation(held.custodian)
  if (held !== undefined && target !== undefined) {
    const asOwner = sameAddress(held.owner, me)
    attempts.push({
      id: 'send-not-held',
      title: `Send pallet ${held.id} to ${nameOf(target)}, although ${nameOf(held.custodian)} holds it`,
      why: asOwner
        ? 'Even the owner cannot move a pallet that is in someone else\'s custody.'
        : 'Only the current custodian may send a pallet.',
      contract: 'escrow',
      functionName: 'createTransfer',
      args: [held.id, target, SHIPMENT],
      expectedError: 'NotCustodian',
    })
  }

  // Cancel a transfer someone else created.
  const notMySending = pending.find((transfer) => !sameAddress(transfer.sender, me))
  if (notMySending !== undefined) {
    attempts.push({
      id: 'cancel-other',
      title: `Cancel ${nameOf(notMySending.sender)}'s transfer of pallet ${notMySending.palletId}`,
      why: 'Only the sender may cancel a transfer.',
      contract: 'escrow',
      functionName: 'cancelTransfer',
      args: [notMySending.id],
      expectedError: 'NotSender',
    })
  }

  // Get a disputed pallet moving again without the Resolver.
  const frozen = data.transfers.find(
    (transfer) =>
      transfer.status === TransferStatus.Disputed &&
      (sameAddress(transfer.sender, me) || sameAddress(transfer.receiver, me)),
  )
  if (frozen !== undefined) {
    const asSender = sameAddress(frozen.sender, me)
    attempts.push({
      id: 'touch-disputed',
      title: asSender
        ? `Cancel the disputed transfer of pallet ${frozen.palletId} to get the deposit moving again`
        : `Accept the disputed transfer of pallet ${frozen.palletId} after all`,
      why: 'While a dispute is open, only the Resolver can close the transfer. The deposit stays frozen.',
      contract: 'escrow',
      functionName: asSender ? 'cancelTransfer' : 'acceptTransfer',
      args: [frozen.id],
      expectedError: 'TransferNotPending',
    })
  }

  // Decide a dispute without being the Resolver, or overpay as the Resolver.
  const dispute = openDisputes[0]
  if (dispute !== undefined) {
    const locked = palletById(data, dispute.palletId)?.depositAmount ?? 0n
    if (state?.isResolver) {
      attempts.push({
        id: 'forfeit-too-much',
        title: `Award the owner ${formatTokens(locked + parseEther('1'))} in dispute ${dispute.id}, although only ${formatTokens(locked)} is locked`,
        why: 'The Resolver can never pay out more than the deposit locked on that pallet.',
        contract: 'escrow',
        functionName: 'resolveDispute',
        args: [dispute.id, Outcome.ForfeitToOwner, locked + parseEther('1')],
        expectedError: 'AmountExceedsDeposit',
      })
    } else {
      attempts.push({
        id: 'resolve-not-resolver',
        title: `Decide dispute ${dispute.id} on pallet ${dispute.palletId} myself`,
        why: 'Only the Dispute Resolver may resolve a dispute, not a party to it.',
        contract: 'escrow',
        functionName: 'resolveDispute',
        args: [dispute.id, Outcome.ReturnToSender, 0n],
        expectedError: 'AccessControlUnauthorizedAccount',
      })
    }
  }

  // Put a written-off pallet back into circulation.
  const retired = data.pallets.find(
    (pallet) => pallet.status === PalletStatus.Retired && sameAddress(pallet.custodian, me),
  )
  const anyone = retired && otherOrganisation(me)
  if (retired !== undefined && anyone !== undefined) {
    attempts.push({
      id: 'send-retired',
      title: `Send the retired pallet ${retired.id} to ${nameOf(anyone)}`,
      why: 'A retired pallet can never be transferred again.',
      contract: 'escrow',
      functionName: 'createTransfer',
      args: [retired.id, anyone, SHIPMENT],
      expectedError: 'PalletNotTransferable',
    })
  }

  // Always available to everyone but the Admin: create money, or let a friend in.
  if (!state?.isAdmin) {
    attempts.push({
      id: 'mint',
      title: 'Mint myself 1,000 test tokens',
      why: 'Only the account that deployed the token can create tokens.',
      contract: 'token',
      functionName: 'mint',
      args: [me, parseEther('1000')],
      expectedError: 'OwnableUnauthorizedAccount',
    })
    attempts.push({
      id: 'register-organisation',
      title: 'Register a new organisation of my choosing',
      why: 'Only the Admin decides who is an organisation.',
      contract: 'escrow',
      functionName: 'registerOrganisation',
      args: ['0x000000000000000000000000000000000000dead', 'Friendly Ltd'],
      expectedError: 'AccessControlUnauthorizedAccount',
    })
  }

  return attempts
}
