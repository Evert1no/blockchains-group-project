<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import DataLabel from '../components/DataLabel.vue'
import QrCode from '../components/QrCode.vue'
import { useSession } from '../composables/useSession'
import { describeError } from '../services/errors'
import { formatTokens, shipmentLabel, shortAddress } from '../services/format'
import {
  custodyChain,
  describeEvent,
  loadPalletHistory,
  type HistoryEntry,
} from '../services/history'
import { palletQrText } from '../services/qr'
import {
  PALLET_STATUS_LABELS,
  activeTransferOf,
  sameAddress,
} from '../services/selectors'
import { PalletStatus } from '../types/contracts'

const { account, data, deployment, nameOf } = useSession()

type Filter = 'all' | 'mine' | 'owned'
const filter = ref<Filter>('all')
const showSheet = ref(false)

const rows = computed(() => {
  if (data.value === null) return []
  const chain = data.value
  const me = account.value.address
  return chain.pallets
    .filter((pallet) => {
      if (filter.value === 'mine') return sameAddress(pallet.custodian, me)
      if (filter.value === 'owned') return sameAddress(pallet.owner, me)
      return true
    })
    .map((pallet) => ({ pallet, transfer: activeTransferOf(chain, pallet.id) }))
})

const STATUS_CLASS = ['at-owner', 'held', 'in-transfer', 'disputed', 'retired']

const print = () => window.print()

// ---------------------------------------------------------------- History

const historyOf = ref<bigint | null>(null)
const history = ref<HistoryEntry[]>([])
const historyError = ref<string | null>(null)
const historyLoading = ref(false)

async function loadHistory() {
  const palletId = historyOf.value
  if (palletId === null || deployment.value === null) return
  historyLoading.value = true
  try {
    const entries = await loadPalletHistory(deployment.value, palletId)
    // Ignore the answer if another pallet was chosen meanwhile.
    if (historyOf.value === palletId) {
      history.value = entries
      historyError.value = null
    }
  } catch (cause) {
    historyError.value = describeError(cause)
  } finally {
    historyLoading.value = false
  }
}

function showHistory(palletId: bigint) {
  if (historyOf.value === palletId) {
    historyOf.value = null
    return
  }
  historyOf.value = palletId
  history.value = []
  void loadHistory()
}

watch(() => data.value?.blockNumber, loadHistory)

const chain = computed(() => custodyChain(history.value).map(nameOf).join(' → '))
const when = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString()
</script>

<template>
  <section v-if="data !== null">
    <div class="no-print">
      <h2>
        Pallet Inventory
        <DataLabel kind="on-chain" />
      </h2>

      <p>
        <label>
          Show
          <select v-model="filter">
            <option value="all">all pallets</option>
            <option value="mine">pallets in the custody of {{ account.role }}</option>
            <option value="owned">pallets owned by {{ account.role }}</option>
          </select>
        </label>
        <span class="muted"> {{ rows.length }} of {{ data.pallets.length }} pallets</span>
        <button type="button" class="link" @click="showSheet = !showSheet">
          {{ showSheet ? 'Hide the QR code sheet' : 'Show QR codes for printing' }}
        </button>
      </p>

      <p v-if="rows.length === 0" class="muted">No pallets match.</p>
      <div v-else-if="!showSheet" class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Pallet ID</th>
              <th>Owner</th>
              <th>Current custodian</th>
              <th>Status</th>
              <th>Deposit locked</th>
              <th>Open transfer</th>
              <th>QR code</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ pallet, transfer } in rows" :key="String(pallet.id)">
              <td>
                <strong>{{ pallet.id }}</strong>
              </td>
              <td>{{ nameOf(pallet.owner) }}</td>
              <td>{{ nameOf(pallet.custodian) }}</td>
              <td>
                <span class="status" :class="STATUS_CLASS[pallet.status]">
                  {{ PALLET_STATUS_LABELS[pallet.status] }}
                </span>
              </td>
              <td>
                <template v-if="pallet.depositAmount > 0n">
                  {{ formatTokens(pallet.depositAmount) }} by {{ nameOf(pallet.depositor) }}
                  <span v-if="pallet.status === PalletStatus.Disputed" class="muted">(frozen)</span>
                </template>
                <span v-else class="muted">None</span>
              </td>
              <td>
                <template v-if="transfer !== undefined">
                  To {{ nameOf(transfer.receiver) }}, shipment
                  {{ shipmentLabel(transfer.shipmentId) }}
                </template>
                <span v-else class="muted">None</span>
              </td>
              <td class="qr-cell">
                <QrCode :text="palletQrText(pallet.id)" :size="72" />
                <code>{{ palletQrText(pallet.id) }}</code>
              </td>
              <td>
                <button
                  type="button"
                  :aria-expanded="historyOf === pallet.id"
                  :aria-label="`${historyOf === pallet.id ? 'Hide history' : 'History'} of pallet ${pallet.id}`"
                  @click="showHistory(pallet.id)"
                >
                  {{ historyOf === pallet.id ? 'Hide history' : 'History' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="historyOf !== null && !showSheet" class="card history">
        <h3>
          History of pallet {{ historyOf }}
          <DataLabel kind="on-chain" />
        </h3>
        <p class="muted">
          Rebuilt from the events the escrow contract emitted. The application stores none of it.
        </p>
        <p v-if="historyError !== null" class="field-error" role="alert">{{ historyError }}</p>
        <p v-else-if="history.length === 0" class="muted">
          {{ historyLoading ? 'Reading events…' : 'No events found for this pallet.' }}
        </p>
        <template v-else>
          <p>
            Custody: <strong>{{ chain }}</strong>
          </p>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Block</th>
                  <th>What happened</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in history" :key="`${entry.transactionHash}-${entry.logIndex}`">
                  <td>{{ when(entry.timestamp) }}</td>
                  <td>{{ entry.blockNumber }}</td>
                  <td>{{ describeEvent(entry.event, nameOf) }}</td>
                  <td>
                    <code :title="entry.transactionHash">
                      {{ shortAddress(entry.transactionHash) }}
                    </code>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>

      <p v-if="!showSheet" class="muted">
        Packaging type of every pallet: {{ data.pallets[0]?.packagingType ?? 'none registered' }}.
        Ownership never changes; custody does. The QR codes are demonstration identifiers, not
        EPAL-issued serial numbers.
      </p>
    </div>

    <!-- The only part of the page that is printed. -->
    <div v-if="showSheet && rows.length > 0" class="print-sheet">
      <p class="no-print">
        <button type="button" class="primary" @click="print">Print this sheet</button>
        <span class="muted">
          {{ rows.length }} {{ rows.length === 1 ? 'code' : 'codes' }}. Cut them out and attach one
          to each pallet, or hold the sheet up to the camera.
        </span>
      </p>
      <div class="qr-grid">
        <figure v-for="{ pallet } in rows" :key="String(pallet.id)">
          <QrCode :text="palletQrText(pallet.id)" :size="180" />
          <figcaption>
            <strong>Pallet {{ pallet.id }}</strong>
            <code>{{ palletQrText(pallet.id) }}</code>
          </figcaption>
        </figure>
      </div>
    </div>
  </section>
</template>
