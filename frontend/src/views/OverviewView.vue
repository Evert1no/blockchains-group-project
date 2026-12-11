<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import DataLabel from '../components/DataLabel.vue'
import { useSession } from '../composables/useSession'
import { boardColumns, type BoardTile } from '../services/board'
import { accountByAddress } from '../services/chain'
import { formatTokens } from '../services/format'
import { formatIdRanges, sameAddress } from '../services/selectors'
import { DisputeStatus } from '../types/contracts'

const { account, data, nameOf, selectAccount } = useSession()

const columns = computed(() => (data.value ? boardColumns(data.value) : []))
const openDisputes = computed(
  () => data.value?.disputes.filter((dispute) => dispute.status === DisputeStatus.Open).length ?? 0,
)

const shortName = (address: `0x${string}`) =>
  accountByAddress(address)?.short ?? nameOf(address)

function caption(tile: BoardTile): string {
  if (tile.state === 'disputed') return 'disputed'
  if (tile.state === 'outgoing' && tile.to !== null) return `to ${shortName(tile.to)}`
  return tile.deposit ? '10 locked' : 'own'
}

// Pallets whose custodian or status has just changed are highlighted briefly.
const HIGHLIGHT_MS = 4_000
const recent = ref<bigint[]>([])
let clearTimer: ReturnType<typeof setTimeout> | undefined

watch(
  () => data.value,
  (now, before) => {
    if (!now || !before) return
    const changed = now.pallets
      .filter((pallet) => {
        const was = before.pallets.find((item) => item.id === pallet.id)
        return (
          was !== undefined &&
          (!sameAddress(was.custodian, pallet.custodian) || was.status !== pallet.status)
        )
      })
      .map((pallet) => pallet.id)
    if (changed.length === 0) return
    recent.value = changed
    clearTimeout(clearTimer)
    clearTimer = setTimeout(() => {
      recent.value = []
    }, HIGHLIGHT_MS)
  },
)

function actAs(address: `0x${string}`) {
  const demo = accountByAddress(address)
  if (demo !== undefined) selectAccount(demo.index)
}
</script>

<template>
  <section v-if="data !== null" class="overview">
    <h2>
      Overview
      <DataLabel kind="on-chain" />
    </h2>

    <div class="board">
      <article
        v-for="column in columns"
        :key="column.address"
        class="board-column"
        :class="{ acting: sameAddress(column.address, account.address) }"
      >
        <header>
          <h3>{{ column.name }}</h3>
          <button
            v-if="!sameAddress(column.address, account.address)"
            type="button"
            class="link"
            @click="actAs(column.address)"
          >
            Act as {{ column.name }}
          </button>
          <span v-else class="muted">Acting account</span>
        </header>

        <dl class="money">
          <div>
            <dt>Wallet</dt>
            <dd>{{ formatTokens(column.balance) }}</dd>
          </div>
          <div>
            <dt>Locked deposit</dt>
            <dd>{{ formatTokens(column.locked) }}</dd>
          </div>
        </dl>

        <h4>
          Holds {{ column.tiles.length }}
          {{ column.tiles.length === 1 ? 'pallet' : 'pallets' }}
        </h4>
        <p v-if="column.tiles.length === 0" class="muted">None</p>
        <ul v-else class="tiles">
          <li
            v-for="tile in column.tiles"
            :key="String(tile.palletId)"
            class="tile"
            :class="[tile.state, { deposit: tile.deposit, recent: recent.includes(tile.palletId) }]"
          >
            <span class="number">{{ tile.palletId }}</span>
            <span class="caption">{{ caption(tile) }}</span>
          </li>
        </ul>

        <template v-if="column.incoming.length > 0">
          <h4>On its way here</h4>
          <ul class="tiles">
            <li
              v-for="item in column.incoming"
              :key="String(item.palletId)"
              class="tile incoming"
              :class="{ disputed: item.disputed }"
            >
              <span class="number">{{ item.palletId }}</span>
              <span class="caption">
                {{ item.disputed ? 'disputed' : 'from' }} {{ shortName(item.from) }}
              </span>
            </li>
          </ul>
        </template>

        <p v-if="column.retired.length > 0" class="retired">
          Retired: {{ column.retired.length === 1 ? 'pallet' : 'pallets' }}
          {{ formatIdRanges(column.retired) }}
        </p>
      </article>
    </div>

    <div class="escrow-strip">
      <div>
        <span class="label">Escrow contract holds</span>
        <strong>{{ formatTokens(data.totalLocked) }}</strong>
      </div>
      <div v-for="column in columns" :key="column.address">
        <span class="label">for {{ column.name }}</span>
        <strong>{{ formatTokens(column.locked) }}</strong>
      </div>
      <div>
        <span class="label">Open disputes</span>
        <strong>{{ openDisputes }}</strong>
      </div>
    </div>

    <p class="legend muted">
      A pallet stays in its sender's column until the receiver confirms receipt. A deposit of
      {{ formatTokens(data.depositAmount) }} is locked for every pallet held by a company that does
      not own it, and returns when the next company takes over.
    </p>
  </section>
</template>
