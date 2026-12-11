<script setup lang="ts">
import { computed, onMounted, watch, type Component } from 'vue'

import AccountSwitcher from './components/AccountSwitcher.vue'
import ActivityLog from './components/ActivityLog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import ConnectionBanner from './components/ConnectionBanner.vue'
import LastChange from './components/LastChange.vue'
import ResetDemo from './components/ResetDemo.vue'
import { useNav, type TabHash } from './composables/useNav'
import { useSession } from './composables/useSession'
import { useTx } from './composables/useTx'
import { shortAddress } from './services/format'
import DashboardView from './views/DashboardView.vue'
import ExceptionsView from './views/ExceptionsView.vue'
import InventoryView from './views/InventoryView.vue'
import OverviewView from './views/OverviewView.vue'
import RulesView from './views/RulesView.vue'
import TransfersView from './views/TransfersView.vue'

const VIEWS: Record<TabHash, Component> = {
  '#overview': OverviewView,
  '#dashboard': DashboardView,
  '#inventory': InventoryView,
  '#transfers': TransfersView,
  '#exceptions': ExceptionsView,
  '#rules': RulesView,
}

const { tabs, current, open, listen } = useNav()
const { data, deployment, start } = useSession()
const view = computed(() => VIEWS[current.value])

const { activity, lastConfirmed } = useTx()
watch(
  () => deployment.value?.deploymentId,
  (now, previous) => {
    if (previous !== undefined && now !== previous) {
      activity.value = []
      lastConfirmed.value = null
    }
  },
)

onMounted(() => {
  start()
  listen()
})
</script>

<template>
  <header>
    <div class="title-row">
      <h1>CircularPack Escrow</h1>
      <AccountSwitcher />
    </div>
    <nav>
      <button
        v-for="tab in tabs"
        :key="tab.hash"
        type="button"
        :class="{ active: tab.hash === current }"
        @click="open(tab.hash)"
      >
        {{ tab.label }}
      </button>
    </nav>
  </header>

  <main>
    <ConnectionBanner />
    <template v-if="data !== null">
      <LastChange />
      <component :is="view" />
      <ActivityLog />
    </template>
  </main>

  <footer v-if="data !== null && deployment !== null">
    Local Hardhat chain, block {{ data.blockNumber }}. Escrow contract
    <code :title="deployment.escrow">{{ shortAddress(deployment.escrow) }}</code
    >. Test tokens have no value.
    <ResetDemo />
  </footer>

  <ConfirmDialog />
</template>
