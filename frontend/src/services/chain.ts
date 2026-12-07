import { createPublicClient, http } from 'viem'
import { hardhat } from 'viem/chains'

// The frontend only ever talks to the local Hardhat chain (chain ID 31337).
// The demo accounts are Hardhat's publicly known development keys and must
// never be connected to any other network.
export const LOCAL_RPC_URL = 'http://127.0.0.1:8545'
export const LOCAL_CHAIN = hardhat

export const publicClient = createPublicClient({
  chain: LOCAL_CHAIN,
  transport: http(LOCAL_RPC_URL),
})

/** Demo roles by Hardhat account index (specification Section 2). */
export const DEMO_ACCOUNTS = [
  { index: 0, role: 'Admin' },
  { index: 1, role: 'Supplier A' },
  { index: 2, role: 'Retailer B' },
  { index: 3, role: 'Warehouse C' },
  { index: 4, role: 'Dispute Resolver' },
] as const

// TODO (plan step 7): wallet clients for the demo accounts, contract
// addresses and ABIs written by the seed script, and a transaction helper
// that reports success only after the receipt arrives.
