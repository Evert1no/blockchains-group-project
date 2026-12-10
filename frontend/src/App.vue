<script setup lang="ts">
import { onMounted, ref, type Component } from 'vue'

import AccountSwitcher from './components/AccountSwitcher.vue'
import ActivityLog from './components/ActivityLog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import ConnectionBanner from './components/ConnectionBanner.vue'
import { useSession } from './composables/useSession'
import { shortAddress } from './services/format'
import DashboardView from './views/DashboardView.vue'
import ExceptionsView from './views/ExceptionsView.vue'
import InventoryView from './views/InventoryView.vue'
import TransfersView from './views/TransfersView.vue'

const tabs: { label: string; view: Component }[] = [
  { label: 'Dashboard', view: DashboardView },
  { label: 'Pallet Inventory', view: InventoryView },
  { label: 'Transfers', view: TransfersView },
  { label: 'Exceptions', view: ExceptionsView },
]

const current = ref(0)
const { data, deployment, start } = useSession()

onMounted(start)
</script>

<template>
  <header>
    <div class="title-row">
      <h1>CircularPack Escrow</h1>
      <AccountSwitcher />
    </div>
    <nav>
      <button
        v-for="(tab, index) in tabs"
        :key="tab.label"
        type="button"
        :class="{ active: index === current }"
        @click="current = index"
      >
        {{ tab.label }}
      </button>
    </nav>
  </header>

  <main>
    <ConnectionBanner />
    <template v-if="data !== null">
      <component :is="tabs[current].view" />
      <ActivityLog />
    </template>
  </main>

  <footer v-if="data !== null && deployment !== null">
    Local Hardhat chain, block {{ data.blockNumber }}. Escrow contract
    <code :title="deployment.escrow">{{ shortAddress(deployment.escrow) }}</code
    >. Test tokens have no value.
  </footer>

  <ConfirmDialog />
</template>
