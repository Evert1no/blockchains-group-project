import { describe, expect, it } from 'vitest'
import { parseEther, stringToHex, zeroAddress, zeroHash } from 'viem'

import { A, B, C, DEPLOYMENT } from '../testing/fixture'
import { accountByAddress } from './chain'
import { parseDeployment } from './deployment'
import { custodyChain, describeEvent, type HistoryEntry, type PalletEvent } from './history'
import { latestSnapshotId, type SnapshotStorage } from './reset'

const nameOf = (address: `0x${string}`) => accountByAddress(address)?.role ?? address
const tokens = (amount: number) => parseEther(String(amount))
const S3 = stringToHex('S3', { size: 32 })

const PALLET_7: PalletEvent[] = [
  { name: 'PalletRegistered', owner: A },
  { name: 'TransferCreated', transferId: 7n, sender: A, receiver: B, shipmentId: stringToHex('S1', { size: 32 }) },
  { name: 'TransferAccepted', transferId: 7n, receiver: B, depositTaken: tokens(10), refundedTo: zeroAddress, refundPaid: 0n },
  { name: 'TransferCreated', transferId: 17n, sender: B, receiver: C, shipmentId: S3 },
  { name: 'DisputeOpened', disputeId: 1n, transferId: 17n, reporter: C, reason: 1, evidenceHash: `0x${'ab'.repeat(32)}` },
  { name: 'DisputeResolved', disputeId: 1n, transferId: 17n, outcome: 2, amountToOwner: tokens(10), amountRefunded: 0n },
]

const entries = (events: PalletEvent[]): HistoryEntry[] =>
  events.map((event, index) => ({
    event,
    blockNumber: BigInt(20 + index),
    logIndex: 0,
    transactionHash: `0x${index.toString(16).padStart(64, '0')}`,
    timestamp: 1_796_000_000n + BigInt(index),
  }))

describe('describeEvent', () => {
  it('tells the story of a pallet lost to a damage dispute', () => {
    expect(PALLET_7.map((event) => describeEvent(event, nameOf))).toEqual([
      'Registered by Supplier A, its owner and first custodian.',
      'Supplier A dispatched it to Retailer B as shipment S1 (transfer #7). Custody did not change.',
      'Retailer B confirmed receipt (transfer #7), became custodian and locked a deposit of 10 CPT.',
      'Retailer B dispatched it to Warehouse C as shipment S3 (transfer #17). Custody did not change.',
      'Warehouse C reported it damaged instead of accepting transfer #17 (dispute #1). Evidence hash recorded. Any deposit on it was frozen.',
      'The Resolver closed dispute #1 with "Forfeit to owner": 10 CPT went to the owner, 0 CPT back to the depositor, and the pallet was retired.',
    ])
  })

  it('describes a hand-over with a refund, and a return to the owner', () => {
    expect(
      describeEvent(
        { name: 'TransferAccepted', transferId: 11n, receiver: C, depositTaken: tokens(10), refundedTo: B, refundPaid: tokens(10) },
        nameOf,
      ),
    ).toBe(
      'Warehouse C confirmed receipt (transfer #11), became custodian and locked a deposit of 10 CPT. Retailer B was refunded 10 CPT.',
    )
    expect(
      describeEvent(
        { name: 'TransferAccepted', transferId: 21n, receiver: A, depositTaken: 0n, refundedTo: C, refundPaid: tokens(10) },
        nameOf,
      ),
    ).toBe(
      'Supplier A confirmed receipt (transfer #21), became custodian and provided no deposit, being the owner. Warehouse C was refunded 10 CPT.',
    )
  })

  it('describes cancellation, a missing report and the other outcomes', () => {
    expect(describeEvent({ name: 'TransferCancelled', transferId: 3n, sender: A }, nameOf)).toBe(
      'Supplier A cancelled transfer #3. Custody did not change.',
    )
    expect(
      describeEvent(
        { name: 'DisputeOpened', disputeId: 2n, transferId: 18n, reporter: C, reason: 0, evidenceHash: zeroHash },
        nameOf,
      ),
    ).toBe(
      'Warehouse C reported it missing instead of accepting transfer #18 (dispute #2). No evidence attached. Any deposit on it was frozen.',
    )
    expect(
      describeEvent(
        { name: 'DisputeResolved', disputeId: 2n, transferId: 18n, outcome: 1, amountToOwner: 0n, amountRefunded: 0n },
        nameOf,
      ),
    ).toBe('The Resolver closed dispute #2 with "Reopen": transfer #18 became pending again.')
    expect(
      describeEvent(
        { name: 'DisputeResolved', disputeId: 3n, transferId: 19n, outcome: 0, amountToOwner: 0n, amountRefunded: 0n },
        nameOf,
      ),
    ).toBe(
      'The Resolver closed dispute #3 with "Return to sender": transfer #19 was cancelled and the pallet stayed with the sender.',
    )
    expect(
      describeEvent(
        { name: 'DisputeResolved', disputeId: 4n, transferId: 20n, outcome: 2, amountToOwner: tokens(4), amountRefunded: tokens(6) },
        nameOf,
      ),
    ).toContain('4 CPT went to the owner, 6 CPT back to the depositor')
  })
})

describe('custodyChain', () => {
  it('follows custody through acceptances only', () => {
    const roundTrip: PalletEvent[] = [
      { name: 'PalletRegistered', owner: A },
      { name: 'TransferCreated', transferId: 1n, sender: A, receiver: B, shipmentId: S3 },
      { name: 'TransferAccepted', transferId: 1n, receiver: B, depositTaken: tokens(10), refundedTo: zeroAddress, refundPaid: 0n },
      { name: 'TransferCreated', transferId: 11n, sender: B, receiver: C, shipmentId: S3 },
      // A cancelled transfer and a reopened dispute do not move custody.
      { name: 'TransferCancelled', transferId: 11n, sender: B },
      { name: 'TransferCreated', transferId: 12n, sender: B, receiver: C, shipmentId: S3 },
      { name: 'DisputeOpened', disputeId: 1n, transferId: 12n, reporter: C, reason: 0, evidenceHash: zeroHash },
      { name: 'DisputeResolved', disputeId: 1n, transferId: 12n, outcome: 1, amountToOwner: 0n, amountRefunded: 0n },
      { name: 'TransferAccepted', transferId: 12n, receiver: C, depositTaken: tokens(10), refundedTo: B, refundPaid: tokens(10) },
      { name: 'TransferAccepted', transferId: 21n, receiver: A, depositTaken: 0n, refundedTo: C, refundPaid: tokens(10) },
    ]
    expect(custodyChain(entries(roundTrip)).map(nameOf)).toEqual([
      'Supplier A',
      'Retailer B',
      'Warehouse C',
      'Supplier A',
    ])
  })

  it('returns a retired pallet to its owner', () => {
    expect(custodyChain(entries(PALLET_7)).map(nameOf)).toEqual([
      'Supplier A',
      'Retailer B',
      'Supplier A',
    ])
  })

  it('does not repeat the owner when the owner itself was the sender', () => {
    const ownerLoss: PalletEvent[] = [
      { name: 'PalletRegistered', owner: A },
      { name: 'TransferCreated', transferId: 1n, sender: A, receiver: B, shipmentId: S3 },
      { name: 'DisputeOpened', disputeId: 1n, transferId: 1n, reporter: B, reason: 0, evidenceHash: zeroHash },
      { name: 'DisputeResolved', disputeId: 1n, transferId: 1n, outcome: 2, amountToOwner: 0n, amountRefunded: 0n },
    ]
    expect(custodyChain(entries(ownerLoss)).map(nameOf)).toEqual(['Supplier A'])
    expect(custodyChain([])).toEqual([])
  })
})

describe('chain snapshots for "Reset demo"', () => {
  const storageWith = (value: string | null): SnapshotStorage => ({
    getItem: () => value,
    setItem: () => {},
  })

  it('reads the snapshot ID from the deployment file', () => {
    expect(parseDeployment({ ...DEPLOYMENT, snapshotId: '0x2' })?.snapshotId).toBe('0x2')
    // A deployment without one, or with a malformed one, is still usable.
    expect(parseDeployment({ ...DEPLOYMENT })?.snapshotId).toBeUndefined()
    expect(parseDeployment({ ...DEPLOYMENT, snapshotId: 7 })).toEqual(DEPLOYMENT)
    expect(parseDeployment({ ...DEPLOYMENT, snapshotId: 'latest' })).toEqual(DEPLOYMENT)
  })

  it('uses the newest of the file snapshot and the one this browser took', () => {
    const fromFile = { ...DEPLOYMENT, snapshotId: '0x5' }
    expect(latestSnapshotId(fromFile, null)).toBe('0x5')
    expect(latestSnapshotId(fromFile, storageWith(null))).toBe('0x5')
    // This browser reset after the file was written.
    expect(latestSnapshotId(fromFile, storageWith('0x9'))).toBe('0x9')
    // The reset script ran after this browser's last reset. Compared as numbers, not text.
    expect(latestSnapshotId({ ...DEPLOYMENT, snapshotId: '0x10' }, storageWith('0x9'))).toBe('0x10')
  })

  it('reports that no reset is possible without any snapshot', () => {
    expect(latestSnapshotId(DEPLOYMENT, null)).toBeUndefined()
    expect(latestSnapshotId(DEPLOYMENT, storageWith('not an id'))).toBeUndefined()
    expect(latestSnapshotId(DEPLOYMENT, storageWith('0x3'))).toBe('0x3')
  })

  it('survives storage that throws', () => {
    const broken: SnapshotStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    }
    expect(latestSnapshotId({ ...DEPLOYMENT, snapshotId: '0x5' }, broken)).toBe('0x5')
  })
})
