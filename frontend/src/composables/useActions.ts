import { zeroHash, type Address, type Hex } from 'viem'

import {
  DISPUTE_REASON_LABELS,
  OUTCOME_LABELS,
  outcomeEffects,
  viewDispute,
} from '../services/disputes'
import { encodeShipment, formatTokens, shipmentLabel } from '../services/format'
import { Outcome, type DisputeReason } from '../types/contracts'
import {
  checkReceipt,
  formatIdRanges,
  palletById,
} from '../services/selectors'
import { escrowWrite, tokenWrite } from '../services/tx'
import { useSession } from './useSession'
import { useTx, type TxStep } from './useTx'

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`

export function useActions() {
  const { account, data, deployment, nameOf } = useSession()
  const { request } = useTx()

  function context() {
    if (deployment.value === null || data.value === null) {
      throw new Error('The local chain is not connected.')
    }
    return {
      deployment: deployment.value,
      data: data.value,
      signer: account.value,
    }
  }

  function dispatchShipment(
    receiver: Address,
    palletIds: readonly bigint[],
    label: string,
  ): Promise<boolean> {
    const { deployment, signer } = context()
    const shipmentId = encodeShipment(label)
    return request({
      title: `Dispatch ${plural(palletIds.length, 'pallet')} (${formatIdRanges(palletIds)}) to ${nameOf(receiver)} as shipment ${label.trim()}`,
      signer,
      details: [
        'One transfer is created per pallet. Each is a separate transaction; they are not atomic.',
        'Custody and tokens do not change until the receiver accepts.',
      ],
      steps: palletIds.map((palletId) => ({
        label: `Create transfer for pallet ${palletId}`,
        send: () =>
          escrowWrite(deployment, signer.index, 'createTransfer', [
            palletId,
            receiver,
            shipmentId,
          ]),
      })),
    })
  }

  function confirmReceipt(transferIds: readonly bigint[]): Promise<boolean> {
    const { deployment, data, signer } = context()
    const check = checkReceipt(data, signer.address, transferIds)
    if (check.problem !== null) return Promise.reject(new Error(check.problem))

    const palletIds = transferIds.map(
      (id) => data.transfers.find((transfer) => transfer.id === id)!.palletId,
    )
    const details = [
      check.deposit > 0n
        ? `Deposit locked from ${signer.role}: ${formatTokens(check.deposit)} (${formatTokens(data.depositAmount)} per pallet).`
        : `${signer.role} owns ${palletIds.length === 1 ? 'this pallet' : 'these pallets'}, so no deposit is taken.`,
    ]
    if (check.refunds > 0n) {
      const depositor = palletById(data, palletIds[0])!.depositor
      details.push(
        `Deposit refunded to ${nameOf(depositor)} in the same transaction: ${formatTokens(check.refunds)}.`,
      )
    }
    details.push('All pallets are accepted in one transaction: all succeed or none do.')

    const steps: TxStep[] = []
    if (check.approvalNeeded) {
      steps.push({
        label: `Approve ${formatTokens(check.deposit)} to the escrow contract`,
        send: () =>
          tokenWrite(deployment, signer.index, 'approve', [
            deployment.escrow,
            check.deposit,
          ]),
      })
    }
    steps.push({
      label: `Accept ${plural(transferIds.length, 'pallet')} (${formatIdRanges(palletIds)})`,
      send: () =>
        escrowWrite(deployment, signer.index, 'acceptTransfers', [[...transferIds]]),
    })

    return request({
      title: `Confirm receipt of ${plural(transferIds.length, 'pallet')} (${formatIdRanges(palletIds)})`,
      signer,
      details,
      steps,
    })
  }

  function cancelTransfers(transferIds: readonly bigint[]): Promise<boolean> {
    const { deployment, data, signer } = context()
    const transfers = transferIds.map(
      (id) => data.transfers.find((transfer) => transfer.id === id)!,
    )
    return request({
      title: `Cancel ${plural(transfers.length, 'transfer')} (${plural(transfers.length, 'pallet')} ${formatIdRanges(transfers.map((t) => t.palletId))})`,
      signer,
      details: [
        'Cancelling moves no tokens and does not change custody.',
        ...(transfers.length > 1
          ? ['Each cancellation is a separate transaction; they are not atomic.']
          : []),
      ],
      steps: transfers.map((transfer) => ({
        label: `Cancel transfer ${transfer.id} (pallet ${transfer.palletId})`,
        send: () =>
          escrowWrite(deployment, signer.index, 'cancelTransfer', [transfer.id]),
      })),
    })
  }

  function openDispute(
    transferId: bigint,
    reason: DisputeReason,
    evidenceHash: Hex,
  ): Promise<boolean> {
    const { deployment, data, signer } = context()
    const transfer = data.transfers.find((item) => item.id === transferId)
    if (transfer === undefined) {
      return Promise.reject(new Error(`Transfer ${transferId} does not exist.`))
    }
    const pallet = palletById(data, transfer.palletId)!
    const reasonText = DISPUTE_REASON_LABELS[reason].toLowerCase()
    return request({
      title: `Report pallet ${transfer.palletId} as ${reasonText} (shipment ${shipmentLabel(transfer.shipmentId)} from ${nameOf(transfer.sender)})`,
      signer,
      details: [
        `The transfer and the pallet become Disputed. ${nameOf(transfer.sender)} remains the custodian.`,
        pallet.depositAmount > 0n
          ? `${nameOf(pallet.depositor)}'s deposit of ${formatTokens(pallet.depositAmount)} is frozen until the Resolver decides.`
          : 'No deposit is locked on this pallet, so there is nothing to freeze.',
        `${signer.role} deposits nothing and takes no responsibility for the pallet.`,
        evidenceHash === zeroHash
          ? 'No evidence is attached.'
          : `Evidence hash stored on-chain: ${evidenceHash}. The file itself is not uploaded.`,
      ],
      steps: [
        {
          label: `Open a ${DISPUTE_REASON_LABELS[reason]} dispute on transfer ${transferId}`,
          send: () =>
            escrowWrite(deployment, signer.index, 'openDispute', [
              transferId,
              reason,
              evidenceHash,
            ]),
        },
      ],
    })
  }

  function resolveDispute(
    disputeId: bigint,
    outcome: Outcome,
    amountToOwner: bigint,
  ): Promise<boolean> {
    const { deployment, data, signer } = context()
    const dispute = data.disputes.find((item) => item.id === disputeId)
    const view = dispute && viewDispute(data, dispute)
    if (view === undefined) {
      return Promise.reject(new Error(`Dispute ${disputeId} does not exist.`))
    }
    // The contract rejects an amount with any other outcome.
    const amount = outcome === Outcome.ForfeitToOwner ? amountToOwner : 0n
    const outcomeText =
      outcome === Outcome.ForfeitToOwner
        ? `${OUTCOME_LABELS[outcome]} (${formatTokens(amount)})`
        : OUTCOME_LABELS[outcome]
    return request({
      title: `Resolve dispute ${disputeId} on pallet ${view.pallet.id}: ${outcomeText}`,
      signer,
      details: [
        ...outcomeEffects(view, outcome, amount, nameOf),
        'A resolved dispute cannot be resolved again.',
      ],
      steps: [
        {
          label: `Resolve dispute ${disputeId} with ${outcomeText}`,
          send: () =>
            escrowWrite(deployment, signer.index, 'resolveDispute', [
              disputeId,
              outcome,
              amount,
            ]),
        },
      ],
    })
  }

  return { dispatchShipment, confirmReceipt, cancelTransfers, openDispute, resolveDispute }
}
