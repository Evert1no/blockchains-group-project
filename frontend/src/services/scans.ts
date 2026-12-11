import type { Address, Hash } from 'viem'

import { PalletStatus, TransferStatus } from '../types/contracts'
import type { ChainData } from './chainData'
import { parsePalletQr } from './qr'
import { activeTransferOf, palletById, sameAddress } from './selectors'
import { shipmentLabel } from './format'

export type ScanKind =
  | 'expected'
  | 'wrong-destination'
  | 'disputed'
  | 'outgoing'
  | 'own'
  | 'not-in-transit'
  | 'retired'
  | 'unknown-pallet'
  | 'invalid-code'

export interface ScanRecord {
  id: string
  time: string
  scanner: Address
  text: string
  palletId: string | null
  kind: ScanKind
  transferId: string | null
  sender: Address | null
  intendedReceiver: Address | null
  shipment: string | null
  custodian: Address | null
  error: string | null
}

type Classification = Pick<
  ScanRecord,
  'kind' | 'transferId' | 'sender' | 'intendedReceiver' | 'shipment' | 'custodian'
>

const NOTHING: Classification = {
  kind: 'unknown-pallet',
  transferId: null,
  sender: null,
  intendedReceiver: null,
  shipment: null,
  custodian: null,
}

export function classifyScan(
  data: ChainData,
  scanner: Address,
  palletId: bigint,
): Classification {
  const pallet = palletById(data, palletId)
  if (pallet === undefined) return NOTHING

  const transfer = activeTransferOf(data, palletId)
  if (transfer === undefined) {
    let kind: ScanKind = 'not-in-transit'
    if (pallet.status === PalletStatus.Retired) kind = 'retired'
    else if (sameAddress(pallet.custodian, scanner)) kind = 'own'
    return { ...NOTHING, kind, custodian: pallet.custodian }
  }

  let kind: ScanKind
  if (sameAddress(transfer.receiver, scanner)) {
    kind = transfer.status === TransferStatus.Pending ? 'expected' : 'disputed'
  } else if (sameAddress(transfer.sender, scanner)) {
    kind = 'outgoing'
  } else {
    kind = 'wrong-destination'
  }
  return {
    kind,
    transferId: transfer.id.toString(),
    sender: transfer.sender,
    intendedReceiver: transfer.receiver,
    shipment: shipmentLabel(transfer.shipmentId),
    custodian: pallet.custodian,
  }
}

export function createScan(
  data: ChainData,
  scanner: Address,
  text: string,
  now: Date = new Date(),
): ScanRecord {
  const base = {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    time: now.toISOString(),
    scanner,
    text: text.trim().slice(0, 200),
  }
  const parsed = parsePalletQr(text)
  if (!parsed.ok) {
    return { ...base, ...NOTHING, kind: 'invalid-code', palletId: null, error: parsed.error }
  }
  return {
    ...base,
    ...classifyScan(data, scanner, parsed.palletId),
    palletId: parsed.palletId.toString(),
    error: null,
  }
}

export function isException(kind: ScanKind): boolean {
  return (
    kind === 'wrong-destination' ||
    kind === 'not-in-transit' ||
    kind === 'retired' ||
    kind === 'unknown-pallet'
  )
}

export function describeScan(
  scan: ScanRecord,
  nameOf: (address: Address) => string,
): string {
  const pallet = `Pallet ${scan.palletId}`
  const me = nameOf(scan.scanner)
  switch (scan.kind) {
    case 'expected':
      return `${pallet} is expected: shipment ${scan.shipment} from ${nameOf(scan.sender!)}.`
    case 'wrong-destination':
      return `Incorrect delivery. ${pallet} is addressed to ${nameOf(scan.intendedReceiver!)} (shipment ${scan.shipment} from ${nameOf(scan.sender!)}), not to ${me}. ${me} cannot accept it.`
    case 'disputed':
      return `${pallet} is addressed to ${me}, but its transfer is disputed and waits for the Resolver.`
    case 'outgoing':
      return `${pallet} was dispatched by ${me} to ${nameOf(scan.intendedReceiver!)} (shipment ${scan.shipment}) and has not been accepted yet.`
    case 'own':
      return `${pallet} is in the custody of ${me} and has no open transfer.`
    case 'not-in-transit':
      return `Unexpected pallet. ${pallet} is in the custody of ${nameOf(scan.custodian!)} and no transfer has been created for it.`
    case 'retired':
      return `${pallet} is retired and can no longer be transferred.`
    case 'unknown-pallet':
      return `${pallet} is not registered.`
    case 'invalid-code':
      return scan.error ?? 'The code could not be read.'
  }
}

// ------------------------------------------------------------- Comparison

export interface ShipmentComparison {
  matched: bigint[]
  missing: bigint[]
  unexpected: bigint[]
}

const sortedUnique = (ids: readonly bigint[]) =>
  [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

export function compareShipment(
  expected: readonly bigint[],
  scanned: readonly bigint[],
): ShipmentComparison {
  const expectedSet = new Set(expected)
  const scannedSet = new Set(scanned)
  return {
    matched: sortedUnique(expected.filter((id) => scannedSet.has(id))),
    missing: sortedUnique(expected.filter((id) => !scannedSet.has(id))),
    unexpected: sortedUnique(scanned.filter((id) => !expectedSet.has(id))),
  }
}

// ---------------------------------------------------------------- Storage

const STORAGE_PREFIX = 'circularpack:scans:'
const MAX_STORED_SCANS = 500

export interface ScanStorage {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const scansStorageKey = (deploymentId: Hash) => `${STORAGE_PREFIX}${deploymentId}`

function isScanRecord(value: unknown): value is ScanRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.time === 'string' &&
    typeof record.scanner === 'string' &&
    typeof record.text === 'string' &&
    typeof record.kind === 'string' &&
    (record.palletId === null || typeof record.palletId === 'string')
  )
}

export function loadScans(storage: ScanStorage, deploymentId: Hash): ScanRecord[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(scansStorageKey(deploymentId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isScanRecord) : []
  } catch {
    return []
  }
}

export function saveScans(
  storage: ScanStorage,
  deploymentId: Hash,
  scans: readonly ScanRecord[],
): void {
  try {
    storage.setItem(
      scansStorageKey(deploymentId),
      JSON.stringify(scans.slice(0, MAX_STORED_SCANS)),
    )
  } catch {
    // Storage is full or blocked. The scans stay in memory for this session.
  }
}

export function purgeOtherDeployments(storage: ScanStorage, deploymentId: Hash): void {
  try {
    const keep = scansStorageKey(deploymentId)
    const stale: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key !== null && key.startsWith(STORAGE_PREFIX) && key !== keep) stale.push(key)
    }
    stale.forEach((key) => storage.removeItem(key))
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
}
