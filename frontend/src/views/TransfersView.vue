<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Address } from 'viem'

import DataLabel from '../components/DataLabel.vue'
import PalletScanner from '../components/PalletScanner.vue'
import { useActions } from '../composables/useActions'
import { useScans } from '../composables/useScans'
import { useSession } from '../composables/useSession'
import { useTx } from '../composables/useTx'
import { describeError } from '../services/errors'
import { formatTokens, shipmentLabel, shipmentLabelError } from '../services/format'
import { compareShipment, describeScan, isException, type ScanRecord } from '../services/scans'
import {
  TRANSFER_STATUS_LABELS,
  allOpenShipments,
  checkReceipt,
  completedTransfers,
  disputedIn,
  formatIdRanges,
  incomingShipments,
  isLabelReused,
  outgoingShipments,
  pendingIn,
  sameAddress,
  sendablePallets,
  suggestShipmentLabel,
  type Shipment,
} from '../services/selectors'
import { TransferStatus } from '../types/contracts'

const { account, data, me, nameOf } = useSession()
const { dialog } = useTx()
const { dispatchShipment, confirmReceipt, cancelTransfers } = useActions()
const { myScans, record, clearMine } = useScans()

const busy = computed(() => dialog.value !== null)
const isOrganisation = computed(() => me.value?.isOrganisation === true)
const error = ref<string | null>(null)

async function run(action: () => Promise<boolean>): Promise<boolean> {
  error.value = null
  try {
    return await action()
  } catch (cause) {
    error.value = describeError(cause)
    return false
  }
}

const byId = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0)
const time = (iso: string) => new Date(iso).toLocaleTimeString()

// ------------------------------------------------------ Create a shipment

const receiver = ref<Address | ''>('')
const selectedPallets = ref<bigint[]>([])
const label = ref('')
const labelEdited = ref(false)

const receivers = computed(
  () =>
    data.value?.organisations.filter(
      (org) => !sameAddress(org.address, account.value.address),
    ) ?? [],
)
const sendable = computed(() =>
  data.value ? sendablePallets(data.value, account.value.address) : [],
)
const suggestedLabel = computed(() => (data.value ? suggestShipmentLabel(data.value) : 'S1'))

// Keep the label on the next free suggestion until the user types their own.
watch(
  suggestedLabel,
  (suggestion) => {
    if (!labelEdited.value) label.value = suggestion
  },
  { immediate: true },
)

// Drop pallets from the selection once they can no longer be sent.
watch(sendable, (pallets) => {
  const available = new Set(pallets.map((pallet) => pallet.id))
  selectedPallets.value = selectedPallets.value.filter((id) => available.has(id))
})

const labelProblem = computed(() => shipmentLabelError(label.value))
const labelReused = computed(
  () =>
    data.value !== null &&
    receiver.value !== '' &&
    labelProblem.value === undefined &&
    isLabelReused(data.value, account.value.address, receiver.value, label.value),
)
const canDispatch = computed(
  () =>
    !busy.value &&
    receiver.value !== '' &&
    selectedPallets.value.length > 0 &&
    labelProblem.value === undefined,
)

function selectAllPallets() {
  selectedPallets.value = sendable.value.map((pallet) => pallet.id)
}

async function dispatch() {
  if (receiver.value === '') return
  const to = receiver.value
  const sent = await run(() =>
    dispatchShipment(to, [...selectedPallets.value].sort(byId), label.value),
  )
  if (sent) {
    selectedPallets.value = []
    labelEdited.value = false
    label.value = suggestedLabel.value
  }
}

// ------------------------------------------------------------- Checkpoint

const lastScan = ref<{ scan: ScanRecord; note: string | null } | null>(null)

function onScan(text: string) {
  error.value = null
  const scan = record(text)
  let note: string | null = null

  if (scan.kind === 'own' && scan.palletId !== null) {
    const palletId = BigInt(scan.palletId)
    if (sendable.value.some((pallet) => pallet.id === palletId)) {
      if (!selectedPallets.value.includes(palletId)) {
        selectedPallets.value = [...selectedPallets.value, palletId]
      }
      note = 'Added to the shipment being prepared below.'
    }
  } else if (scan.kind === 'expected' && scan.transferId !== null) {
    // A fresh scan overrides an earlier manual untick.
    const next = { ...manualReceived.value }
    delete next[scan.transferId]
    manualReceived.value = next
    note = 'Marked as received below. Custody changes only when receipt is confirmed.'
  } else if (scan.kind === 'wrong-destination') {
    note = 'Recorded as an incorrect-delivery exception. Custody and escrow are unchanged.'
  }
  lastScan.value = { scan, note }
}

// -------------------------------------------------------- Incoming, receipt

const incoming = computed(() =>
  data.value ? incomingShipments(data.value, account.value.address) : [],
)

const scannedAt = computed(() => {
  const times = new Map<string, string>()
  for (const scan of myScans.value) {
    if (scan.kind === 'expected' && scan.transferId !== null && !times.has(scan.transferId)) {
      times.set(scan.transferId, scan.time)
    }
  }
  return times
})

const manualReceived = ref<Record<string, boolean>>({})

const isReceived = (transferId: bigint) =>
  manualReceived.value[transferId.toString()] ?? scannedAt.value.has(transferId.toString())

function setReceived(transferId: bigint, received: boolean) {
  manualReceived.value = { ...manualReceived.value, [transferId.toString()]: received }
}

function tickAll(shipment: Shipment, received: boolean) {
  const next = { ...manualReceived.value }
  for (const transfer of pendingIn(shipment)) next[transfer.id.toString()] = received
  manualReceived.value = next
}

const receivedIds = (shipment: Shipment) =>
  pendingIn(shipment)
    .map((transfer) => transfer.id)
    .filter(isReceived)

function comparison(shipment: Shipment) {
  const expected = pendingIn(shipment)
  return compareShipment(
    expected.map((transfer) => transfer.palletId),
    expected
      .filter((transfer) => scannedAt.value.has(transfer.id.toString()))
      .map((transfer) => transfer.palletId),
  )
}

const receiptCheck = (shipment: Shipment) =>
  checkReceipt(data.value!, account.value.address, receivedIds(shipment))

const accept = (shipment: Shipment) => run(() => confirmReceipt(receivedIds(shipment)))

// ------------------------------------------------------- Outgoing, history

const outgoing = computed(() =>
  data.value ? outgoingShipments(data.value, account.value.address) : [],
)
const everyOpenShipment = computed(() => (data.value ? allOpenShipments(data.value) : []))
const history = computed(() =>
  data.value
    ? completedTransfers(data.value, isOrganisation.value ? account.value.address : undefined)
    : [],
)

const cancel = (transferIds: bigint[]) => run(() => cancelTransfers(transferIds))

const createdAt = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString()

// Start clean when the acting account changes.
watch(
  () => account.value.index,
  () => {
    receiver.value = ''
    selectedPallets.value = []
    labelEdited.value = false
    label.value = suggestedLabel.value
    manualReceived.value = {}
    lastScan.value = null
    error.value = null
  },
)
</script>

<template>
  <section v-if="data !== null && me !== null">
    <h2>Transfers</h2>

    <p v-if="error !== null" class="banner problem" role="alert">{{ error }}</p>

    <!-- Accounts that are not organisations get a read-only overview. -->
    <template v-if="!isOrganisation">
      <p class="banner info">
        {{ account.role }} is not an organisation, so it cannot send or receive pallets. Switch to
        Supplier A, Retailer B or Warehouse C to act on a shipment.
      </p>
      <h3>
        Open shipments
        <DataLabel kind="on-chain" />
      </h3>
      <p v-if="everyOpenShipment.length === 0" class="muted">No transfers are pending or disputed.</p>
      <table v-else>
        <thead>
          <tr>
            <th>Shipment</th>
            <th>From</th>
            <th>To</th>
            <th>Awaiting receipt</th>
            <th>Disputed</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="shipment in everyOpenShipment" :key="shipment.key">
            <td>{{ shipment.label }}</td>
            <td>{{ nameOf(shipment.sender) }}</td>
            <td>{{ nameOf(shipment.receiver) }}</td>
            <td>{{ formatIdRanges(pendingIn(shipment).map((t) => t.palletId)) }}</td>
            <td>{{ formatIdRanges(disputedIn(shipment).map((t) => t.palletId)) }}</td>
          </tr>
        </tbody>
      </table>
    </template>

    <template v-else>
      <!-- Checkpoint -->
      <div class="card">
        <h3>
          Scan a pallet
          <DataLabel kind="local" />
        </h3>
        <p class="muted">
          Scan at dispatch to pick pallets for a shipment, and at receipt to check a delivery
          against what is expected. A scan is an observation: it is stored in this browser only and
          never changes custody.
        </p>
        <PalletScanner @scan="onScan" />

        <div
          v-if="lastScan !== null"
          class="scan-result"
          :class="{
            exception: isException(lastScan.scan.kind) || lastScan.scan.kind === 'invalid-code',
            good: lastScan.scan.kind === 'expected' || lastScan.scan.kind === 'own',
          }"
          role="status"
        >
          <strong>{{ describeScan(lastScan.scan, nameOf) }}</strong>
          <span v-if="lastScan.note !== null">{{ lastScan.note }}</span>
        </div>

        <template v-if="myScans.length > 0">
          <h4>
            Scans by {{ account.role }} in this browser
            <button type="button" class="link" @click="clearMine">Clear</button>
          </h4>
          <ul class="scan-list">
            <li
              v-for="scan in myScans.slice(0, 8)"
              :key="scan.id"
              :class="{ exception: isException(scan.kind) || scan.kind === 'invalid-code' }"
            >
              <time>{{ time(scan.time) }}</time>
              <span>{{ describeScan(scan, nameOf) }}</span>
            </li>
          </ul>
          <p v-if="myScans.length > 8" class="muted">
            Showing the latest 8 of {{ myScans.length }} scans.
          </p>
        </template>
      </div>

      <!-- Create a shipment -->
      <div class="card">
        <h3>Create a shipment</h3>
        <p v-if="sendable.length === 0" class="muted">
          {{ account.role }} has no pallets that can be sent. Pallets with an open transfer or a
          dispute, and retired pallets, cannot be sent.
        </p>
        <form v-else @submit.prevent="dispatch">
          <div class="field">
            <label for="receiver">Receiver</label>
            <select id="receiver" v-model="receiver" required>
              <option value="" disabled>Choose an organisation</option>
              <option v-for="org in receivers" :key="org.address" :value="org.address">
                {{ org.name }}
              </option>
            </select>
          </div>

          <div class="field">
            <label for="shipment-label">Shipment label</label>
            <input
              id="shipment-label"
              v-model="label"
              maxlength="31"
              autocomplete="off"
              :aria-invalid="labelProblem !== undefined"
              @input="labelEdited = true"
            />
            <span v-if="labelProblem !== undefined" class="field-error">{{ labelProblem }}</span>
            <span v-else-if="labelReused" class="field-warning">
              {{ account.role }} already used "{{ label.trim() }}" for this receiver. The two
              shipments would be shown as one. Suggested: {{ suggestedLabel }}.
            </span>
            <span v-else class="muted">Stored on-chain with every transfer of this shipment.</span>
          </div>

          <fieldset>
            <legend>
              Pallets to send
              <button type="button" class="link" @click="selectAllPallets">Select all</button>
              <button type="button" class="link" @click="selectedPallets = []">Clear</button>
            </legend>
            <label v-for="pallet in sendable" :key="String(pallet.id)" class="check">
              <input v-model="selectedPallets" type="checkbox" :value="pallet.id" />
              Pallet {{ pallet.id }}
            </label>
          </fieldset>

          <p class="muted">
            Scan pallets above or tick them here. Dispatching creates one transfer per pallet, as
            separate transactions. Custody and tokens do not move until
            {{ receiver === '' ? 'the receiver' : nameOf(receiver) }} confirms receipt.
          </p>
          <button type="submit" class="primary" :disabled="!canDispatch">
            Dispatch {{ selectedPallets.length }}
            {{ selectedPallets.length === 1 ? 'pallet' : 'pallets' }}
          </button>
        </form>
      </div>

      <!-- Incoming -->
      <h3>Incoming shipments</h3>
      <p v-if="incoming.length === 0" class="muted">Nothing is on its way to {{ account.role }}.</p>
      <div v-for="shipment in incoming" :key="shipment.key" class="card">
        <h4>Shipment {{ shipment.label }} from {{ nameOf(shipment.sender) }}</h4>

        <div v-if="pendingIn(shipment).length > 0" class="stats compare">
          <div class="stat">
            <span class="label">Expected <DataLabel kind="on-chain" /></span>
            <span class="value">{{ pendingIn(shipment).length }}</span>
            <span class="hint">
              Pallets {{ formatIdRanges(pendingIn(shipment).map((t) => t.palletId)) }}
            </span>
          </div>
          <div class="stat">
            <span class="label">Scanned <DataLabel kind="local" /></span>
            <span class="value">{{ comparison(shipment).matched.length }}</span>
            <span class="hint">
              {{
                comparison(shipment).matched.length > 0
                  ? `Pallets ${formatIdRanges(comparison(shipment).matched)}`
                  : 'None yet'
              }}
            </span>
          </div>
          <div class="stat">
            <span class="label">Not scanned</span>
            <span class="value">{{ comparison(shipment).missing.length }}</span>
            <span class="hint">
              {{
                comparison(shipment).missing.length > 0
                  ? `Pallets ${formatIdRanges(comparison(shipment).missing)}`
                  : 'All expected pallets were scanned'
              }}
            </span>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Received</th>
              <th>Pallet</th>
              <th>Transfer</th>
              <th>Status</th>
              <th>Scan</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="transfer in shipment.transfers" :key="String(transfer.id)">
              <td>
                <input
                  v-if="transfer.status === TransferStatus.Pending"
                  type="checkbox"
                  :checked="isReceived(transfer.id)"
                  :aria-label="`Pallet ${transfer.palletId} received`"
                  @change="setReceived(transfer.id, ($event.target as HTMLInputElement).checked)"
                />
              </td>
              <td>{{ transfer.palletId }}</td>
              <td>#{{ transfer.id }}</td>
              <td>
                <span class="status" :class="transfer.status === TransferStatus.Disputed ? 'disputed' : 'in-transfer'">
                  {{ TRANSFER_STATUS_LABELS[transfer.status] }}
                </span>
                <span v-if="transfer.status === TransferStatus.Disputed" class="muted">
                  Waiting for the Resolver
                </span>
              </td>
              <td>
                <template v-if="scannedAt.has(transfer.id.toString())">
                  Scanned at {{ time(scannedAt.get(transfer.id.toString())!) }}
                </template>
                <span v-else class="muted">Not scanned</span>
              </td>
            </tr>
          </tbody>
        </table>

        <template v-if="pendingIn(shipment).length > 0">
          <p>
            <button type="button" class="link" @click="tickAll(shipment, true)">
              Tick all as received
            </button>
            <button type="button" class="link" @click="tickAll(shipment, false)">Untick all</button>
            <span class="muted">Ticking by hand is the fallback when a code cannot be scanned.</span>
          </p>

          <p v-if="receivedIds(shipment).length === 0" class="muted">
            Scan the pallets that arrived, or tick them by hand. Nothing is accepted until receipt is
            confirmed.
          </p>
          <p v-else-if="receiptCheck(shipment).problem !== null" class="field-error" role="alert">
            {{ receiptCheck(shipment).problem }}
          </p>
          <ul v-else class="summary">
            <li>
              Deposit to lock:
              <strong>{{ formatTokens(receiptCheck(shipment).deposit) }}</strong>
              <span v-if="receiptCheck(shipment).deposit === 0n">
                ({{ account.role }} owns these pallets)
              </span>
            </li>
            <li v-if="receiptCheck(shipment).refunds > 0n">
              Refunded to {{ nameOf(shipment.sender) }}:
              <strong>{{ formatTokens(receiptCheck(shipment).refunds) }}</strong>
            </li>
            <li v-if="receiptCheck(shipment).approvalNeeded">
              The escrow contract is approved for {{ formatTokens(me.allowance) }}, so an approval is
              sent first.
            </li>
          </ul>
          <button
            type="button"
            class="primary"
            :disabled="busy || receiptCheck(shipment).problem !== null"
            @click="accept(shipment)"
          >
            Confirm receipt of {{ receivedIds(shipment).length }}
            {{ receivedIds(shipment).length === 1 ? 'pallet' : 'pallets' }}
          </button>
          <p class="muted">
            Leave pallets that did not arrive or arrived damaged unticked. They stay with the sender;
            they can be reported on the Exceptions tab.
          </p>
        </template>
      </div>

      <!-- Outgoing -->
      <h3>
        Outgoing shipments
        <DataLabel kind="on-chain" />
      </h3>
      <p v-if="outgoing.length === 0" class="muted">{{ account.role }} has nothing in transit.</p>
      <div v-for="shipment in outgoing" :key="shipment.key" class="card">
        <h4>Shipment {{ shipment.label }} to {{ nameOf(shipment.receiver) }}</h4>
        <table>
          <thead>
            <tr>
              <th>Pallet</th>
              <th>Transfer</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="transfer in shipment.transfers" :key="String(transfer.id)">
              <td>{{ transfer.palletId }}</td>
              <td>#{{ transfer.id }}</td>
              <td>
                <span class="status" :class="transfer.status === TransferStatus.Disputed ? 'disputed' : 'in-transfer'">
                  {{ TRANSFER_STATUS_LABELS[transfer.status] }}
                </span>
              </td>
              <td>
                <button
                  v-if="transfer.status === TransferStatus.Pending"
                  type="button"
                  :disabled="busy"
                  @click="cancel([transfer.id])"
                >
                  Cancel
                </button>
                <span v-else class="muted">Only the Resolver can close a disputed transfer</span>
              </td>
            </tr>
          </tbody>
        </table>
        <button
          v-if="pendingIn(shipment).length > 1"
          type="button"
          :disabled="busy"
          @click="cancel(pendingIn(shipment).map((t) => t.id))"
        >
          Cancel all {{ pendingIn(shipment).length }} pending transfers
        </button>
      </div>
    </template>

    <!-- Completed -->
    <h3>
      Completed transfers
      <DataLabel kind="on-chain" />
    </h3>
    <p v-if="history.length === 0" class="muted">No transfers have been accepted or cancelled yet.</p>
    <div v-else class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Transfer</th>
            <th>Shipment</th>
            <th>Pallet</th>
            <th>From</th>
            <th>To</th>
            <th>Result</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="transfer in history" :key="String(transfer.id)">
            <td>#{{ transfer.id }}</td>
            <td>{{ shipmentLabel(transfer.shipmentId) }}</td>
            <td>{{ transfer.palletId }}</td>
            <td>{{ nameOf(transfer.sender) }}</td>
            <td>{{ nameOf(transfer.receiver) }}</td>
            <td>
              <span class="status" :class="transfer.status === TransferStatus.Accepted ? 'held' : 'retired'">
                {{ TRANSFER_STATUS_LABELS[transfer.status] }}
              </span>
            </td>
            <td>{{ createdAt(transfer.createdAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
