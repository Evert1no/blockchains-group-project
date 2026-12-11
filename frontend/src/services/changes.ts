import type { Address } from 'viem'

import { PalletStatus } from '../types/contracts'
import type { ChainData } from './chainData'
import { formatAmount, TOKEN_SYMBOL } from './format'
import { activeTransferOf, formatIdRanges, sameAddress } from './selectors'

type NameOf = (address: Address) => string

function signed(delta: bigint): string {
  return `${delta > 0n ? '+' : '−'}${formatAmount(delta > 0n ? delta : -delta)} ${TOKEN_SYMBOL}`
}

const pallets = (ids: bigint[]) => `${ids.length === 1 ? 'Pallet' : 'Pallets'} ${formatIdRanges(ids)}`

function group(entries: [key: string, palletId: bigint][]): [string, bigint[]][] {
  const groups = new Map<string, bigint[]>()
  for (const [key, palletId] of entries) {
    groups.set(key, [...(groups.get(key) ?? []), palletId])
  }
  return [...groups.entries()]
}

export function describeChanges(before: ChainData, after: ChainData, nameOf: NameOf): string[] {
  const lines: string[] = []

  const moved: [string, bigint][] = []
  const dispatched: [string, bigint][] = []
  const disputed: bigint[] = []
  const reopened: bigint[] = []
  const closed: [string, bigint][] = []
  const retired: [string, bigint][] = []
  const registered: [string, bigint][] = []

  for (const now of after.pallets) {
    const was = before.pallets.find((pallet) => pallet.id === now.id)
    if (was === undefined) {
      registered.push([nameOf(now.owner), now.id])
      continue
    }
    if (now.status === PalletStatus.Retired && was.status !== PalletStatus.Retired) {
      retired.push([nameOf(now.custodian), now.id])
    } else if (!sameAddress(was.custodian, now.custodian)) {
      moved.push([`${nameOf(was.custodian)} → ${nameOf(now.custodian)}`, now.id])
    } else if (was.status !== now.status) {
      if (now.status === PalletStatus.InTransfer && was.status === PalletStatus.Disputed) {
        reopened.push(now.id)
      } else if (now.status === PalletStatus.InTransfer) {
        const transfer = activeTransferOf(after, now.id)
        dispatched.push([transfer ? nameOf(transfer.receiver) : 'the receiver', now.id])
      } else if (now.status === PalletStatus.Disputed) {
        disputed.push(now.id)
      } else {
        // Back to AtOwner or Held without changing hands: cancelled or returned to the sender.
        closed.push([nameOf(now.custodian), now.id])
      }
    }
  }

  for (const [owner, ids] of group(registered)) {
    lines.push(`${pallets(ids)}: registered by ${owner}.`)
  }
  for (const [route, ids] of group(moved)) {
    lines.push(`${pallets(ids)}: custody ${route}.`)
  }
  for (const [receiver, ids] of group(dispatched)) {
    lines.push(`${pallets(ids)}: dispatched, awaiting receipt by ${receiver}. Custody unchanged.`)
  }
  if (disputed.length > 0) {
    lines.push(`${pallets(disputed)}: disputed. Custody unchanged, any deposit frozen.`)
  }
  if (reopened.length > 0) {
    lines.push(`${pallets(reopened)}: transfer pending again.`)
  }
  for (const [custodian, ids] of group(closed)) {
    lines.push(`${pallets(ids)}: transfer closed, ${ids.length === 1 ? 'stays' : 'stay'} with ${custodian}.`)
  }
  for (const [owner, ids] of group(retired)) {
    lines.push(`${pallets(ids)}: retired, back with ${owner} as owner.`)
  }

  for (const address of Object.keys(after.accounts) as Address[]) {
    const was = before.accounts[address]
    const now = after.accounts[address]
    if (was === undefined) continue
    const parts: string[] = []
    if (now.balance !== was.balance) parts.push(`wallet ${signed(now.balance - was.balance)}`)
    if (now.locked !== was.locked) parts.push(`locked ${signed(now.locked - was.locked)}`)
    if (parts.length > 0) lines.push(`${nameOf(address)}: ${parts.join(', ')}.`)
  }
  if (after.totalLocked !== before.totalLocked) {
    lines.push(
      `Escrow contract: ${signed(after.totalLocked - before.totalLocked)}, now holds ${formatAmount(after.totalLocked)} ${TOKEN_SYMBOL}.`,
    )
  }

  return lines.length > 0 ? lines : ['No pallet changed hands and no tokens moved.']
}
