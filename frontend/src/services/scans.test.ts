import { describe, expect, it } from 'vitest'

import { A, B, C, DEPLOYMENT, initialState, midDemoState, pallet } from '../testing/fixture'
import { PalletStatus } from '../types/contracts'
import { accountByAddress } from './chain'
import { QR_PREFIX, palletQrText, parsePalletQr } from './qr'
import {
  classifyScan,
  compareShipment,
  createScan,
  describeScan,
  isException,
  loadScans,
  purgeOtherDeployments,
  saveScans,
  scansStorageKey,
  type ScanStorage,
} from './scans'

const nameOf = (address: `0x${string}`) => accountByAddress(address)?.role ?? address

describe('QR identifier', () => {
  it('has the format circularpack:pallet:<id>', () => {
    expect(palletQrText(7n)).toBe('circularpack:pallet:7')
    expect(QR_PREFIX).toBe('circularpack:pallet:')
  })

  it('reads the identifier a generated code carries', () => {
    for (const id of [1n, 7n, 10n, 4711n, 2n ** 256n - 1n]) {
      expect(parsePalletQr(palletQrText(id))).toEqual({ ok: true, palletId: id })
    }
  })

  it('accepts a bare number as manual entry, and stray whitespace or capitals', () => {
    expect(parsePalletQr('7')).toEqual({ ok: true, palletId: 7n })
    expect(parsePalletQr('  10 \n')).toEqual({ ok: true, palletId: 10n })
    expect(parsePalletQr(' circularpack:pallet:7 ')).toEqual({ ok: true, palletId: 7n })
    expect(parsePalletQr('CircularPack:Pallet:7')).toEqual({ ok: true, palletId: 7n })
    expect(parsePalletQr('007')).toEqual({ ok: true, palletId: 7n })
  })

  it('rejects pallet ID 0', () => {
    expect(parsePalletQr('0')).toEqual({ ok: false, error: 'Pallet ID 0 is not valid.' })
    expect(parsePalletQr('circularpack:pallet:0')).toMatchObject({ ok: false })
    expect(parsePalletQr('000')).toMatchObject({ ok: false })
  })

  it('rejects text that is not a pallet code', () => {
    for (const text of [
      '',
      '   ',
      'https://example.org/pallet/7',
      'circularpack:pallet:',
      'circularpack:pallet:seven',
      'circularpack:pallet:7; DROP',
      'circularpack:pallet:-7',
      'circularpack:pallet:7.5',
      'circularpack:box:7',
      'pallet 7',
      '-7',
      '7e3',
      '0x7',
      'circularpack:pallet:' + '9'.repeat(79),
      (2n ** 256n).toString(),
    ]) {
      expect(parsePalletQr(text), text).toMatchObject({ ok: false })
    }
  })

  it('says what format it expects', () => {
    const result = parsePalletQr('https://example.org')
    expect(result.ok === false && result.error).toBe(
      'This is not a CircularPack pallet code. Expected circularpack:pallet:<id>, for example circularpack:pallet:7.',
    )
  })
})

describe('compareShipment', () => {
  it('finds 10 expected, 8 received, 2 missing', () => {
    const expected = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n]
    const result = compareShipment(expected, expected.slice(0, 8))
    expect(result.matched).toHaveLength(8)
    expect(result.missing).toEqual([9n, 10n])
    expect(result.unexpected).toEqual([])
  })

  it('reports pallets that were scanned but not expected', () => {
    expect(compareShipment([6n, 7n, 8n], [6n, 7n, 3n])).toEqual({
      matched: [6n, 7n],
      missing: [8n],
      unexpected: [3n],
    })
  })

  it('counts repeated scans once and sorts the result', () => {
    expect(compareShipment([8n, 6n, 7n], [7n, 7n, 6n, 7n, 12n, 12n])).toEqual({
      matched: [6n, 7n],
      missing: [8n],
      unexpected: [12n],
    })
  })

  it('handles empty lists', () => {
    expect(compareShipment([], [])).toEqual({ matched: [], missing: [], unexpected: [] })
    expect(compareShipment([1n], [])).toEqual({ matched: [], missing: [1n], unexpected: [] })
    expect(compareShipment([], [1n])).toEqual({ matched: [], missing: [], unexpected: [1n] })
  })
})

describe('classifyScan', () => {
  it('recognises a pallet the scanner is expecting', () => {
    expect(classifyScan(midDemoState(), C, 6n)).toEqual({
      kind: 'expected',
      transferId: '16',
      sender: B,
      intendedReceiver: C,
      shipment: 'S3',
      custodian: B,
    })
  })

  it('flags a pallet addressed to another organisation as a wrong destination', () => {
    // Pallet 9 is on its way from B to A; C scans it.
    expect(classifyScan(midDemoState(), C, 9n)).toEqual({
      kind: 'wrong-destination',
      transferId: '20',
      sender: B,
      intendedReceiver: A,
      shipment: 'S4',
      custodian: B,
    })
    // Demo Step 1: A -> B is pending and C scans pallet 1.
    const state = initialState()
    state.pallets[0] = pallet(1, A, PalletStatus.InTransfer)
    state.transfers = [{ ...midDemoState().transfers[0], status: 0 }]
    expect(classifyScan(state, C, 1n)).toMatchObject({
      kind: 'wrong-destination',
      intendedReceiver: B,
      sender: A,
      shipment: 'S1',
    })
  })

  it('distinguishes the other cases', () => {
    const state = midDemoState()
    expect(classifyScan(state, C, 7n).kind).toBe('disputed')
    expect(classifyScan(state, B, 6n).kind).toBe('outgoing')
    expect(classifyScan(state, B, 10n).kind).toBe('own')
    expect(classifyScan(state, C, 3n).kind).toBe('own')
    // Pallet 10 is held by B with no transfer; A and C should not have it.
    expect(classifyScan(state, C, 10n)).toMatchObject({ kind: 'not-in-transit', custodian: B })
    expect(classifyScan(state, A, 3n)).toMatchObject({ kind: 'not-in-transit', custodian: C })
    expect(classifyScan(state, C, 99n).kind).toBe('unknown-pallet')

    state.pallets[9] = pallet(10, A, PalletStatus.Retired)
    expect(classifyScan(state, A, 10n).kind).toBe('retired')
    expect(classifyScan(state, C, 10n).kind).toBe('retired')
  })

  it('treats wrong destinations and stray pallets as exceptions', () => {
    expect(isException('wrong-destination')).toBe(true)
    expect(isException('not-in-transit')).toBe(true)
    expect(isException('unknown-pallet')).toBe(true)
    expect(isException('retired')).toBe(true)
    expect(isException('expected')).toBe(false)
    expect(isException('own')).toBe(false)
    expect(isException('outgoing')).toBe(false)
    expect(isException('disputed')).toBe(false)
  })
})

describe('scan records', () => {
  const now = new Date('2026-11-29T10:15:00.000Z')

  it('records the scanner, the time and the classification', () => {
    const scan = createScan(midDemoState(), C, ' circularpack:pallet:9 ', now)
    expect(scan).toMatchObject({
      time: '2026-11-29T10:15:00.000Z',
      scanner: C,
      text: 'circularpack:pallet:9',
      palletId: '9',
      kind: 'wrong-destination',
      transferId: '20',
      intendedReceiver: A,
      error: null,
    })
    expect(scan.id).toMatch(/^\d+-[a-z0-9]+$/)
  })

  it('records unreadable text as an invalid code', () => {
    const scan = createScan(midDemoState(), C, 'https://example.org', now)
    expect(scan).toMatchObject({ kind: 'invalid-code', palletId: null, transferId: null })
    expect(scan.error).toMatch(/not a CircularPack pallet code/)
  })

  it('describes each kind of scan in the organisations\' terms', () => {
    const state = midDemoState()
    const say = (scanner: `0x${string}`, text: string) =>
      describeScan(createScan(state, scanner, text, now), nameOf)

    expect(say(C, '6')).toBe('Pallet 6 is expected: shipment S3 from Retailer B.')
    expect(say(C, '9')).toBe(
      'Incorrect delivery. Pallet 9 is addressed to Supplier A (shipment S4 from Retailer B), not to Warehouse C. Warehouse C cannot accept it.',
    )
    expect(say(C, '7')).toBe(
      'Pallet 7 is addressed to Warehouse C, but its transfer is disputed and waits for the Resolver.',
    )
    expect(say(B, '6')).toBe(
      'Pallet 6 was dispatched by Retailer B to Warehouse C (shipment S3) and has not been accepted yet.',
    )
    expect(say(B, '10')).toBe('Pallet 10 is in the custody of Retailer B and has no open transfer.')
    expect(say(C, '10')).toBe(
      'Unexpected pallet. Pallet 10 is in the custody of Retailer B and no transfer has been created for it.',
    )
    expect(say(C, '99')).toBe('Pallet 99 is not registered.')
    expect(say(C, 'hello')).toMatch(/not a CircularPack pallet code/)
  })
})

describe('scan storage', () => {
  function fakeStorage(initial: Record<string, string> = {}) {
    const items = new Map(Object.entries(initial))
    const storage: ScanStorage = {
      get length() {
        return items.size
      },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
    }
    return { storage, items }
  }

  const id = DEPLOYMENT.deploymentId
  const otherId = `0x${'ab'.repeat(32)}` as const

  it('keeps scans per deployment and returns them unchanged', () => {
    const { storage } = fakeStorage()
    const scans = [
      createScan(midDemoState(), C, '9'),
      createScan(midDemoState(), C, '6'),
    ]
    saveScans(storage, id, scans)
    expect(loadScans(storage, id)).toEqual(scans)
    expect(loadScans(storage, otherId)).toEqual([])
  })

  it('discards scans of earlier deployments and leaves other data alone', () => {
    const { storage, items } = fakeStorage({
      [scansStorageKey(otherId)]: '[]',
      [scansStorageKey(id)]: '[]',
      'circularpack:account': '2',
      'unrelated-key': 'x',
    })
    purgeOtherDeployments(storage, id)
    expect([...items.keys()].sort()).toEqual(
      ['circularpack:account', scansStorageKey(id), 'unrelated-key'].sort(),
    )
  })

  it('survives corrupt or foreign data', () => {
    const { storage } = fakeStorage({ [scansStorageKey(id)]: '{not json' })
    expect(loadScans(storage, id)).toEqual([])

    const valid = createScan(midDemoState(), C, '6')
    const mixed = fakeStorage({
      [scansStorageKey(id)]: JSON.stringify([valid, { junk: true }, null, 'text']),
    })
    expect(loadScans(mixed.storage, id)).toEqual([valid])

    const notArray = fakeStorage({ [scansStorageKey(id)]: '{"a":1}' })
    expect(loadScans(notArray.storage, id)).toEqual([])
  })

  it('does not throw when storage refuses to write or read', () => {
    const broken: ScanStorage = {
      length: 1,
      key: () => {
        throw new Error('blocked')
      },
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('quota exceeded')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    expect(() => saveScans(broken, id, [])).not.toThrow()
    expect(loadScans(broken, id)).toEqual([])
    expect(() => purgeOtherDeployments(broken, id)).not.toThrow()
  })
})
