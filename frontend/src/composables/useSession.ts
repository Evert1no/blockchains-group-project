import { computed, ref, shallowRef } from 'vue'
import type { Address } from 'viem'

import { DEMO_ACCOUNTS, accountByAddress, type DemoAccount } from '../services/chain'
import { loadChainData, type AccountState, type ChainData } from '../services/chainData'
import { connect, type ConnectionState, type Deployment } from '../services/deployment'
import { describeError } from '../services/errors'
import { shortAddress } from '../services/format'

const POLL_INTERVAL_MS = 2_000
const ACCOUNT_STORAGE_KEY = 'circularpack:account'
const DEFAULT_ACCOUNT_INDEX = 1 // Supplier A

const connection = shallowRef<ConnectionState>({ status: 'connecting' })
const data = shallowRef<ChainData | null>(null)
const dataError = ref<string | null>(null)
const accountIndex = ref(loadAccountIndex())

function loadAccountIndex(): number {
  // A link such as /?account=3 opens the page as that demo account.
  try {
    const requested = new URLSearchParams(location.search).get('account')
    if (
      requested !== null &&
      /^\d$/.test(requested) &&
      DEMO_ACCOUNTS.some((account) => account.index === Number(requested))
    ) {
      return Number(requested)
    }
  } catch {
    // Not running in a browser.
  }
  try {
    const stored = Number(localStorage.getItem(ACCOUNT_STORAGE_KEY))
    if (DEMO_ACCOUNTS.some((account) => account.index === stored)) return stored
  } catch {
    // Storage is unavailable; the choice is a convenience only.
  }
  return DEFAULT_ACCOUNT_INDEX
}

const deployment = computed<Deployment | null>(() =>
  connection.value.status === 'ready' ? connection.value.deployment : null,
)

const account = computed<DemoAccount>(
  () => DEMO_ACCOUNTS.find((a) => a.index === accountIndex.value) ?? DEMO_ACCOUNTS[0],
)

const me = computed<AccountState | null>(
  () => data.value?.accounts[account.value.address] ?? null,
)

function selectAccount(index: number) {
  if (!DEMO_ACCOUNTS.some((a) => a.index === index)) return
  accountIndex.value = index
  try {
    localStorage.setItem(ACCOUNT_STORAGE_KEY, String(index))
  } catch {
    // See loadAccountIndex.
  }
}

function nameOf(address: Address): string {
  const organisation = data.value?.organisations.find(
    (org) => org.address.toLowerCase() === address.toLowerCase(),
  )
  return organisation?.name ?? accountByAddress(address)?.role ?? shortAddress(address)
}

async function refresh(): Promise<void> {
  const current = deployment.value
  if (current === null) {
    data.value = null
    return
  }
  try {
    const next = await loadChainData(current)
    // Ignore the result if the deployment changed while reading.
    if (deployment.value?.deploymentId === current.deploymentId) {
      data.value = next
      dataError.value = null
    }
  } catch (error) {
    dataError.value = describeError(error)
  }
}

function sameConnection(a: ConnectionState, b: ConnectionState): boolean {
  if (a.status !== b.status) return false
  if (a.status === 'ready' && b.status === 'ready') {
    return a.deployment.deploymentId === b.deployment.deploymentId
  }
  if (a.status === 'wrong-chain' && b.status === 'wrong-chain') {
    return a.chainId === b.chainId
  }
  return true
}

let polling = false

async function poll(): Promise<void> {
  if (polling) return
  polling = true
  try {
    const next = await connect()
    if (!sameConnection(connection.value, next)) {
      connection.value = next
      data.value = null
    } else if (next.status === 'ready') {
      // Same deployment, but the file may carry a newer snapshot ID.
      connection.value = next
    }
    await refresh()
  } finally {
    polling = false
  }
}

let started = false

function start(): void {
  if (started) return
  started = true
  void poll()
  setInterval(() => void poll(), POLL_INTERVAL_MS)
}

export function useSession() {
  return {
    accounts: DEMO_ACCOUNTS,
    connection,
    deployment,
    account,
    accountIndex,
    me,
    data,
    dataError,
    selectAccount,
    nameOf,
    refresh,
    start,
  }
}
