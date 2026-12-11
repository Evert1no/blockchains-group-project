import { computed, ref } from 'vue'

import { describeError } from '../services/errors'
import { latestSnapshotId, resetChain, type SnapshotStorage } from '../services/reset'
import { useScans } from './useScans'
import { useSession } from './useSession'
import { useTx } from './useTx'

const resetting = ref(false)
const error = ref<string | null>(null)

function storage(): SnapshotStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function useReset() {
  const { deployment, refresh } = useSession()
  const { clearAll } = useScans()
  const { activity, dialog, lastConfirmed } = useTx()

  const available = computed(
    () => deployment.value !== null && latestSnapshotId(deployment.value, storage()) !== undefined,
  )

  async function reset(): Promise<boolean> {
    if (deployment.value === null || resetting.value || dialog.value !== null) return false
    resetting.value = true
    error.value = null
    try {
      await resetChain(deployment.value, storage())
      // Scans and the activity log describe a state that no longer exists.
      clearAll()
      activity.value = []
      lastConfirmed.value = null
      await refresh()
      return true
    } catch (cause) {
      error.value = describeError(cause)
      return false
    } finally {
      resetting.value = false
    }
  }

  return { available, resetting, error, reset }
}
