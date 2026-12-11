import { ref } from 'vue'

export const TABS = [
  { label: 'Overview', hash: '#overview' },
  { label: 'Dashboard', hash: '#dashboard' },
  { label: 'Pallet Inventory', hash: '#inventory' },
  { label: 'Transfers', hash: '#transfers' },
  { label: 'Exceptions', hash: '#exceptions' },
  { label: 'Break the rules', hash: '#rules' },
] as const

export type TabHash = (typeof TABS)[number]['hash']

function hashFromLocation(): TabHash {
  try {
    const match = TABS.find((tab) => tab.hash === location.hash)
    if (match !== undefined) return match.hash
  } catch {
    // Not running in a browser.
  }
  return TABS[0].hash
}

const current = ref<TabHash>(hashFromLocation())

function open(hash: TabHash) {
  current.value = hash
  try {
    history.replaceState(null, '', hash)
  } catch {
    // Not running in a browser.
  }
}

function listen() {
  window.addEventListener('hashchange', () => {
    current.value = hashFromLocation()
  })
}

export function useNav() {
  return { tabs: TABS, current, open, listen }
}
