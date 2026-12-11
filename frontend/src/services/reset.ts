import { createTestClient, http, type Hex } from 'viem'

import { LOCAL_CHAIN, LOCAL_RPC_URL, verifyLocalChain, LOCAL_CHAIN_ID } from './chain'
import type { Deployment } from './deployment'

const STORAGE_PREFIX = 'circularpack:snapshot:'

export interface SnapshotStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const isSnapshotId = (value: unknown): value is Hex =>
  typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value)

export function latestSnapshotId(
  deployment: Deployment,
  storage: SnapshotStorage | null,
): Hex | undefined {
  const candidates: Hex[] = []
  if (isSnapshotId(deployment.snapshotId)) candidates.push(deployment.snapshotId)
  try {
    const stored = storage?.getItem(`${STORAGE_PREFIX}${deployment.deploymentId}`)
    if (isSnapshotId(stored)) candidates.push(stored)
  } catch {
    // Storage is unavailable; use the deployment file only.
  }
  if (candidates.length === 0) return undefined
  return candidates.reduce((a, b) => (BigInt(b) > BigInt(a) ? b : a))
}

export const RESET_UNAVAILABLE =
  'The chain cannot be reset from this page any more. Run `npm run reset` in the blockchain folder instead; this page reconnects by itself.'

export async function resetChain(
  deployment: Deployment,
  storage: SnapshotStorage | null,
): Promise<void> {
  if ((await verifyLocalChain()) !== LOCAL_CHAIN_ID) {
    throw new Error('Only the local Hardhat chain can be reset.')
  }
  const snapshotId = latestSnapshotId(deployment, storage)
  if (snapshotId === undefined) throw new Error(RESET_UNAVAILABLE)

  const testClient = createTestClient({
    mode: 'hardhat',
    chain: LOCAL_CHAIN,
    transport: http(LOCAL_RPC_URL),
  })
  const restored = await testClient.request({ method: 'evm_revert', params: [snapshotId] })
  if ((restored as unknown) !== true) throw new Error(RESET_UNAVAILABLE)

  // The restored snapshot is spent. Take the next one before anything else happens.
  const next = await testClient.snapshot()
  try {
    storage?.setItem(`${STORAGE_PREFIX}${deployment.deploymentId}`, next)
  } catch {
    // Without storage, this browser can reset once per page load at most.
  }
}
