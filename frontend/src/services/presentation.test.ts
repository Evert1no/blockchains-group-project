import { describe, expect, it } from 'vitest'
import { parseEther } from 'viem'

import {
  A,
  B,
  C,
  initialState,
  midDemoState,
  pallet,
  transfer,
} from '../testing/fixture'
import { Outcome, PalletStatus, TransferStatus } from '../types/contracts'
import { boardColumns } from './board'
import { DEMO_ACCOUNTS, accountByAddress } from './chain'
import type { ChainData } from './chainData'
import { describeChanges } from './changes'
import { cheatAttempts } from './cheats'

const nameOf = (address: `0x${string}`) => accountByAddress(address)?.role ?? address
const tokens = (amount: number) => parseEther(String(amount))
const [ADMIN_ACCOUNT, , B_ACCOUNT, C_ACCOUNT, RESOLVER_ACCOUNT] = DEMO_ACCOUNTS

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

function dispatchedToB(ids: number[]): ChainData {
  const state = initialState()
  state.transfers = ids.map((id, index) => transfer(index + 1, id, A, B, 'S1', TransferStatus.Pending))
  for (const id of ids) state.pallets[id - 1] = pallet(id, A, PalletStatus.InTransfer)
  return state
}

function acceptedByB(ids: number[]): ChainData {
  const state = dispatchedToB(ids)
  state.transfers = state.transfers.map((item) => ({ ...item, status: TransferStatus.Accepted }))
  for (const id of ids) state.pallets[id - 1] = pallet(id, B, PalletStatus.Held, B)
  const amount = tokens(10 * ids.length)
  state.accounts[B] = { ...state.accounts[B], balance: tokens(200) - amount, locked: amount }
  state.totalLocked = amount
  state.escrowBalance = amount
  return state
}

// ---------------------------------------------------------------- Board

describe('overview board', () => {
  it('shows the owner holding everything at the start', () => {
    const [a, b, c] = boardColumns(initialState())
    expect([a.name, b.name, c.name]).toEqual(['Supplier A', 'Retailer B', 'Warehouse C'])
    expect(a.tiles.map((tile) => tile.palletId)).toEqual(range(1, 10).map(BigInt))
    expect(a.tiles.every((tile) => tile.state === 'resting' && !tile.deposit)).toBe(true)
    expect(a.balance).toBe(tokens(100))
    expect(b.tiles).toEqual([])
    expect(c.incoming).toEqual([])
  })

  it('keeps a dispatched pallet in the sender\'s column and announces it to the receiver', () => {
    const [a, b, c] = boardColumns(midDemoState())

    // B holds 6-10: three are on their way to C (one disputed), one to A, one rests.
    expect(b.tiles.map((tile) => [Number(tile.palletId), tile.state, tile.to])).toEqual([
      [6, 'outgoing', C],
      [7, 'disputed', C],
      [8, 'outgoing', C],
      [9, 'outgoing', A],
      [10, 'resting', null],
    ])
    expect(b.tiles.every((tile) => tile.deposit)).toBe(true)
    expect(b.tiles[0].shipment).toBe('S3')
    expect(b.incoming).toEqual([])
    expect(b.locked).toBe(tokens(50))

    // C holds 1-5 and expects 6, 7 and 8.
    expect(c.tiles.map((tile) => Number(tile.palletId))).toEqual([1, 2, 3, 4, 5])
    expect(c.incoming.map((item) => [Number(item.palletId), item.disputed])).toEqual([
      [6, false],
      [7, true],
      [8, false],
    ])
    expect(c.incoming[0]).toMatchObject({ from: B, shipment: 'S3' })

    // A holds nothing and expects pallet 9 back.
    expect(a.tiles).toEqual([])
    expect(a.incoming.map((item) => Number(item.palletId))).toEqual([9])
  })

  it('lists a retired pallet apart from the pallets held', () => {
    const state = initialState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    const [a] = boardColumns(state)
    expect(a.retired).toEqual([7n])
    expect(a.tiles.map((tile) => Number(tile.palletId))).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10])
  })

  it('places every pallet in exactly one column', () => {
    for (const state of [initialState(), midDemoState()]) {
      const placed = boardColumns(state).flatMap((column) => [
        ...column.tiles.map((tile) => tile.palletId),
        ...column.retired,
      ])
      expect(placed.sort((x, y) => Number(x - y))).toEqual(state.pallets.map((item) => item.id))
    }
  })
})

// --------------------------------------------------------------- Changes

describe('describeChanges', () => {
  it('reports a dispatch as a change of status only', () => {
    expect(describeChanges(initialState(), dispatchedToB([1, 2, 3]), nameOf)).toEqual([
      'Pallets 1–3: dispatched, awaiting receipt by Retailer B. Custody unchanged.',
    ])
  })

  it('reports an acceptance: custody one way, the deposit the other', () => {
    expect(describeChanges(dispatchedToB([1, 2, 3]), acceptedByB([1, 2, 3]), nameOf)).toEqual([
      'Pallets 1–3: custody Supplier A → Retailer B.',
      'Retailer B: wallet −30 CPT, locked +30 CPT.',
      'Escrow contract: +30 CPT, now holds 30 CPT.',
    ])
  })

  it('reports a hand-over between two non-owners with the refund', () => {
    const before = acceptedByB([1])
    const after = acceptedByB([1])
    after.pallets[0] = pallet(1, C, PalletStatus.Held, C)
    after.accounts[B] = { ...after.accounts[B], balance: tokens(200), locked: 0n }
    after.accounts[C] = { ...after.accounts[C], balance: tokens(190), locked: tokens(10) }
    expect(describeChanges(before, after, nameOf)).toEqual([
      'Pallet 1: custody Retailer B → Warehouse C.',
      'Retailer B: wallet +10 CPT, locked −10 CPT.',
      'Warehouse C: wallet −10 CPT, locked +10 CPT.',
    ])
  })

  it('reports a return to the owner: a refund and no new deposit', () => {
    const before = acceptedByB([1])
    const after = initialState()
    expect(describeChanges(before, after, nameOf)).toEqual([
      'Pallet 1: custody Retailer B → Supplier A.',
      'Retailer B: wallet +10 CPT, locked −10 CPT.',
      'Escrow contract: −10 CPT, now holds 0 CPT.',
    ])
  })

  it('reports a dispute, a reopening and a cancellation without any money moving', () => {
    const pending = dispatchedToB([7, 8])
    const disputed = dispatchedToB([7, 8])
    disputed.pallets[6] = pallet(7, A, PalletStatus.Disputed)
    disputed.pallets[7] = pallet(8, A, PalletStatus.Disputed)
    expect(describeChanges(pending, disputed, nameOf)).toEqual([
      'Pallets 7–8: disputed. Custody unchanged, any deposit frozen.',
    ])

    const reopened = dispatchedToB([7, 8])
    reopened.pallets[6] = pallet(7, A, PalletStatus.Disputed)
    expect(describeChanges(disputed, reopened, nameOf)).toEqual(['Pallet 8: transfer pending again.'])

    expect(describeChanges(dispatchedToB([7]), initialState(), nameOf)).toEqual([
      'Pallet 7: transfer closed, stays with Supplier A.',
    ])
  })

  it('reports a forfeit: the pallet retired and the deposit paid to the owner', () => {
    const before = midDemoState()
    const after = midDemoState()
    after.pallets[6] = pallet(7, A, PalletStatus.Retired)
    after.accounts[A] = { ...after.accounts[A], balance: tokens(110) }
    after.accounts[B] = { ...after.accounts[B], locked: tokens(40) }
    after.totalLocked = tokens(90)
    expect(describeChanges(before, after, nameOf)).toEqual([
      'Pallet 7: retired, back with Supplier A as owner.',
      'Supplier A: wallet +10 CPT.',
      'Retailer B: locked −10 CPT.',
      'Escrow contract: −10 CPT, now holds 90 CPT.',
    ])
  })

  it('says so when nothing changed, for example after an approval only', () => {
    const before = initialState()
    const after = initialState()
    after.accounts[B] = { ...after.accounts[B], allowance: tokens(100) }
    expect(describeChanges(before, after, nameOf)).toEqual([
      'No pallet changed hands and no tokens moved.',
    ])
  })
})

// ---------------------------------------------------------- Break the rules

describe('break the rules', () => {
  const attempts = (state: ChainData, account: (typeof DEMO_ACCOUNTS)[number]) =>
    cheatAttempts(state, account, nameOf)
  const byId = (state: ChainData, account: (typeof DEMO_ACCOUNTS)[number]) =>
    Object.fromEntries(attempts(state, account).map((attempt) => [attempt.id, attempt]))

  it('offers Warehouse C the forbidden calls that fit the state', () => {
    const cheats = byId(midDemoState(), C_ACCOUNT)

    // Pallet 9 is on its way from B to A.
    expect(cheats['accept-other']).toMatchObject({
      title: 'Accept pallet 9, which is addressed to Supplier A',
      functionName: 'acceptTransfer',
      args: [20n],
      expectedError: 'NotReceiver',
    })
    // C has approved nothing, so it cannot take pallet 6 either.
    expect(cheats['accept-no-deposit']).toMatchObject({
      args: [16n],
      expectedError: 'ERC20InsufficientAllowance',
    })
    expect(cheats['send-not-held']).toMatchObject({
      title: 'Send pallet 6 to Supplier A, although Retailer B holds it',
      functionName: 'createTransfer',
      expectedError: 'NotCustodian',
    })
    expect(cheats['cancel-other']).toMatchObject({ functionName: 'cancelTransfer', expectedError: 'NotSender' })
    expect(cheats['touch-disputed']).toMatchObject({
      title: 'Accept the disputed transfer of pallet 7 after all',
      functionName: 'acceptTransfer',
      args: [17n],
      expectedError: 'TransferNotPending',
    })
    expect(cheats['resolve-not-resolver']).toMatchObject({
      title: 'Decide dispute 1 on pallet 7 myself',
      expectedError: 'AccessControlUnauthorizedAccount',
    })
    expect(cheats.mint).toMatchObject({ contract: 'token', expectedError: 'OwnableUnauthorizedAccount' })
    expect(cheats['register-organisation']).toBeDefined()
  })

  it('offers the sender of a disputed transfer to cancel it', () => {
    expect(byId(midDemoState(), B_ACCOUNT)['touch-disputed']).toMatchObject({
      title: 'Cancel the disputed transfer of pallet 7 to get the deposit moving again',
      functionName: 'cancelTransfer',
      expectedError: 'TransferNotPending',
    })
  })

  it('offers the Resolver to overpay, and nothing a party would try', () => {
    const cheats = byId(midDemoState(), RESOLVER_ACCOUNT)
    expect(cheats['forfeit-too-much']).toMatchObject({
      title: 'Award the owner 11 CPT in dispute 1, although only 10 CPT is locked',
      args: [1n, Outcome.ForfeitToOwner, tokens(11)],
      expectedError: 'AmountExceedsDeposit',
    })
    expect(cheats['resolve-not-resolver']).toBeUndefined()
    expect(cheats['touch-disputed']).toBeUndefined()
  })

  it('does not offer the Admin what the Admin is allowed to do', () => {
    const cheats = byId(midDemoState(), ADMIN_ACCOUNT)
    expect(cheats.mint).toBeUndefined()
    expect(cheats['register-organisation']).toBeUndefined()
    // The Admin is not the Resolver and not an organisation.
    expect(cheats['resolve-not-resolver']).toBeDefined()
    expect(cheats['accept-other']).toBeDefined()
  })

  it('offers only what exists: before any transfer there is nothing to take', () => {
    const ids = attempts(initialState(), B_ACCOUNT).map((attempt) => attempt.id)
    expect(ids).toEqual(['send-not-held', 'mint', 'register-organisation'])
  })

  it('offers the owner to recirculate a retired pallet', () => {
    const state = initialState()
    state.pallets[6] = pallet(7, A, PalletStatus.Retired)
    expect(byId(state, DEMO_ACCOUNTS[1])['send-retired']).toMatchObject({
      title: 'Send the retired pallet 7 to Retailer B',
      expectedError: 'PalletNotTransferable',
    })
  })

  it('never offers the same attempt twice', () => {
    for (const account of DEMO_ACCOUNTS) {
      const ids = attempts(midDemoState(), account).map((attempt) => attempt.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })
})
