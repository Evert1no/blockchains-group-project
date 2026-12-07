<script setup lang="ts">
import { ref, type Component } from 'vue'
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
</script>

<template>
  <header>
    <h1>CircularPack Escrow</h1>
    <nav>
      <button
        v-for="(tab, index) in tabs"
        :key="tab.label"
        :class="{ active: index === current }"
        @click="current = index"
      >
        {{ tab.label }}
      </button>
    </nav>
  </header>
  <main>
    <component :is="tabs[current].view" />
  </main>
</template>
