import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
} from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { hardhat } from 'viem/chains'

// The frontend only ever talks to the local Hardhat chain (chain ID 31337).
// The demo accounts are Hardhat's publicly known development keys and must
// never be connected to any other network.
export const LOCAL_RPC_URL = 'http://127.0.0.1:8545'
export const LOCAL_CHAIN = hardhat
export const LOCAL_CHAIN_ID = 31337

/** Hardhat's public test mnemonic. Every key derived from it is public. */
const HARDHAT_TEST_MNEMONIC =
  'test test test test test test test test test test test junk'

/** True only for plain-HTTP URLs that point at this machine. */
export function isLocalRpcUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return (
      protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
    )
  } catch {
    return false
  }
}

if (!isLocalRpcUrl(LOCAL_RPC_URL)) {
  throw new Error(
    `Refusing to start: ${LOCAL_RPC_URL} is not a local address. The demo accounts may only be used on the local chain.`,
  )
}

const transport = http(LOCAL_RPC_URL, { batch: true })

export const publicClient = createPublicClient({
  chain: LOCAL_CHAIN,
  transport,
  pollingInterval: 1_000,
})

export type AccountKind = 'admin' | 'organisation' | 'resolver'

export interface DemoAccount {
  /** Hardhat account index (specification Section 2). */
  index: number
  role: string
  short: string
  kind: AccountKind
  address: Address
}

const ROLES: Omit<DemoAccount, 'address'>[] = [
  { index: 0, role: 'Admin', short: 'Admin', kind: 'admin' },
  { index: 1, role: 'Supplier A', short: 'A', kind: 'organisation' },
  { index: 2, role: 'Retailer B', short: 'B', kind: 'organisation' },
  { index: 3, role: 'Warehouse C', short: 'C', kind: 'organisation' },
  { index: 4, role: 'Dispute Resolver', short: 'Resolver', kind: 'resolver' },
]

const localAccount = (index: number) =>
  mnemonicToAccount(HARDHAT_TEST_MNEMONIC, { addressIndex: index })

/** The five simulated demo accounts. */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = ROLES.map((role) => ({
  ...role,
  address: localAccount(role.index).address,
}))

export function accountByAddress(address: Address): DemoAccount | undefined {
  return DEMO_ACCOUNTS.find(
    (account) => account.address.toLowerCase() === address.toLowerCase(),
  )
}

let chainVerified = false

/**
 * Asks the node for its chain ID and remembers whether it is the local
 * Hardhat chain. Signing is impossible until this has succeeded.
 */
export async function verifyLocalChain(): Promise<number> {
  chainVerified = false
  const chainId = await publicClient.getChainId()
  chainVerified = chainId === LOCAL_CHAIN_ID
  return chainId
}

/**
 * A signing client for one demo account. Throws unless the node has been
 * verified to be the local Hardhat chain.
 */
export function walletFor(index: number) {
  if (!chainVerified) {
    throw new Error(
      'The local chain has not been verified, so the demo accounts cannot sign.',
    )
  }
  if (!DEMO_ACCOUNTS.some((account) => account.index === index)) {
    throw new Error(`Unknown demo account #${index}`)
  }
  return createWalletClient({
    account: localAccount(index),
    chain: LOCAL_CHAIN,
    transport,
  })
}
