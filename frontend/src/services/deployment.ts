import { isAddress, isHash, type Address, type Hash } from 'viem'

import { LOCAL_CHAIN_ID, publicClient, verifyLocalChain } from './chain'

export interface Deployment {
  chainId: number
  token: Address
  escrow: Address
  seededAtBlock: string
  deploymentId: Hash
  snapshotId?: string
}

export type ConnectionState =
  | { status: 'connecting' }
  | { status: 'no-node' }
  | { status: 'wrong-chain'; chainId: number }
  | { status: 'no-deployment' }
  | { status: 'stale-deployment' }
  | { status: 'ready'; deployment: Deployment }

export function parseDeployment(value: unknown): Deployment | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { chainId, token, escrow, seededAtBlock, deploymentId, snapshotId } =
    value as Record<string, unknown>
  if (chainId !== LOCAL_CHAIN_ID) return undefined
  if (typeof token !== 'string' || !isAddress(token)) return undefined
  if (typeof escrow !== 'string' || !isAddress(escrow)) return undefined
  if (typeof seededAtBlock !== 'string' || !/^\d+$/.test(seededAtBlock)) return undefined
  if (typeof deploymentId !== 'string' || !isHash(deploymentId)) return undefined
  const deployment: Deployment = { chainId, token, escrow, seededAtBlock, deploymentId }
  if (typeof snapshotId === 'string' && /^0x[0-9a-f]+$/i.test(snapshotId)) {
    deployment.snapshotId = snapshotId
  }
  return deployment
}

export async function fetchDeploymentFile(): Promise<unknown> {
  try {
    const response = await fetch(`/deployment.json?t=${Date.now()}`, {
      cache: 'no-store',
    })
    if (!response.ok) return undefined
    // The dev server answers unknown paths with index.html, which is not JSON.
    return await response.json()
  } catch {
    return undefined
  }
}

export async function connect(
  loadFile: () => Promise<unknown> = fetchDeploymentFile,
): Promise<ConnectionState> {
  let chainId: number
  try {
    chainId = await verifyLocalChain()
  } catch {
    return { status: 'no-node' }
  }
  if (chainId !== LOCAL_CHAIN_ID) return { status: 'wrong-chain', chainId }

  const deployment = parseDeployment(await loadFile())
  if (deployment === undefined) return { status: 'no-deployment' }

  try {
    const block = await publicClient.getBlock({
      blockNumber: BigInt(deployment.seededAtBlock),
    })
    if (block.hash !== deployment.deploymentId) return { status: 'stale-deployment' }
    const code = await publicClient.getCode({ address: deployment.escrow })
    if (code === undefined || code === '0x') return { status: 'stale-deployment' }
  } catch {
    // The node was restarted and has not reached that block yet.
    return { status: 'stale-deployment' }
  }
  return { status: 'ready', deployment }
}
