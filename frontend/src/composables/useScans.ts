import { computed, ref, watch } from 'vue'

import {
  createScan,
  loadScans,
  purgeOtherDeployments,
  saveScans,
  type ScanRecord,
  type ScanStorage,
} from '../services/scans'
import { sameAddress } from '../services/selectors'
import { useSession } from './useSession'

const { account, data, deployment } = useSession()

const scans = ref<ScanRecord[]>([])

function storage(): ScanStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

// Load the scans of the connected deployment, and drop those of earlier ones.
watch(
  () => deployment.value?.deploymentId ?? null,
  (deploymentId) => {
    const store = storage()
    if (deploymentId === null || store === null) {
      scans.value = []
      return
    }
    purgeOtherDeployments(store, deploymentId)
    scans.value = loadScans(store, deploymentId)
  },
  { immediate: true },
)

function persist() {
  const store = storage()
  if (store !== null && deployment.value !== null) {
    saveScans(store, deployment.value.deploymentId, scans.value)
  }
}

const myScans = computed(() =>
  scans.value.filter((scan) => sameAddress(scan.scanner, account.value.address)),
)

function record(text: string): ScanRecord {
  if (data.value === null) throw new Error('The local chain is not connected.')
  const scan = createScan(data.value, account.value.address, text)
  scans.value = [scan, ...scans.value]
  persist()
  return scan
}

function clearMine() {
  scans.value = scans.value.filter(
    (scan) => !sameAddress(scan.scanner, account.value.address),
  )
  persist()
}

function clearAll() {
  scans.value = []
  persist()
}

export function useScans() {
  return { scans, myScans, record, clearMine, clearAll }
}
