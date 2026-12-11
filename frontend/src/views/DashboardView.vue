<script setup lang="ts">
import { computed } from 'vue'

import DataLabel from '../components/DataLabel.vue'
import { useSession } from '../composables/useSession'
import { formatTokens } from '../services/format'
import {
  disputedIn,
  formatIdRanges,
  heldPallets,
  incomingShipments,
  outgoingShipments,
  pendingIn,
  retiredPallets,
  type Shipment,
} from '../services/selectors'
import { DisputeStatus } from '../types/contracts'

const { account, data, me, nameOf } = useSession()

const KIND_TEXT = {
  admin: 'Admin. Registers organisations and grants the Resolver role. Holds no pallets.',
  organisation: 'Registered organisation. Can hold, send and receive pallets.',
  resolver: 'Dispute Resolver. Resolves disputes. Holds no pallets.',
} as const

const held = computed(() => (data.value ? heldPallets(data.value, account.value.address) : []))
const retired = computed(() =>
  data.value ? retiredPallets(data.value, account.value.address) : [],
)
const incoming = computed(() =>
  data.value ? incomingShipments(data.value, account.value.address) : [],
)
const outgoing = computed(() =>
  data.value ? outgoingShipments(data.value, account.value.address) : [],
)
const openDisputes = computed(
  () => data.value?.disputes.filter((dispute) => dispute.status === DisputeStatus.Open).length ?? 0,
)

const ids = (shipment: Shipment, which: 'pending' | 'disputed') =>
  formatIdRanges(
    (which === 'pending' ? pendingIn(shipment) : disputedIn(shipment)).map((t) => t.palletId),
  )
</script>

<template>
  <section v-if="data !== null && me !== null">
    <h2>Dashboard</h2>

    <div class="card">
      <h3>
        {{ account.role }}
        <DataLabel kind="simulated" />
      </h3>
      <p>{{ KIND_TEXT[account.kind] }}</p>
      <p>
        Wallet address <code>{{ account.address }}</code>
      </p>
    </div>

    <h3>
      Balances and pallets
      <DataLabel kind="on-chain" />
    </h3>
    <div class="stats">
      <div class="stat">
        <span class="label">Token balance</span>
        <span class="value">{{ formatTokens(me.balance) }}</span>
        <span class="hint">In the wallet, free to use</span>
      </div>
      <div class="stat">
        <span class="label">Locked deposit</span>
        <span class="value">{{ formatTokens(me.locked) }}</span>
        <span class="hint">Held by the escrow contract</span>
      </div>
      <div class="stat">
        <span class="label">Pallets held</span>
        <span class="value">{{ held.length }}</span>
        <span class="hint">{{ held.length > 0 ? `Pallets ${formatIdRanges(held.map((p) => p.id))}` : 'None' }}</span>
      </div>
      <div class="stat">
        <span class="label">Retired pallets</span>
        <span class="value">{{ retired.length }}</span>
        <span class="hint">
          {{ retired.length > 0 ? `Pallets ${formatIdRanges(retired.map((p) => p.id))}, written off` : 'None' }}
        </span>
      </div>
    </div>

    <template v-if="me.isOrganisation">
      <h3>
        Pending incoming transfers
        <DataLabel kind="on-chain" />
      </h3>
      <p v-if="incoming.length === 0" class="muted">Nothing is on its way to {{ account.role }}.</p>
      <table v-else>
        <thead>
          <tr>
            <th>Shipment</th>
            <th>From</th>
            <th>Awaiting receipt</th>
            <th>Disputed</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="shipment in incoming" :key="shipment.key">
            <td>{{ shipment.label }}</td>
            <td>{{ nameOf(shipment.sender) }}</td>
            <td>{{ ids(shipment, 'pending') }}</td>
            <td>{{ ids(shipment, 'disputed') }}</td>
          </tr>
        </tbody>
      </table>

      <h3>
        Pending outgoing transfers
        <DataLabel kind="on-chain" />
      </h3>
      <p v-if="outgoing.length === 0" class="muted">{{ account.role }} has nothing in transit.</p>
      <table v-else>
        <thead>
          <tr>
            <th>Shipment</th>
            <th>To</th>
            <th>Awaiting receipt</th>
            <th>Disputed</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="shipment in outgoing" :key="shipment.key">
            <td>{{ shipment.label }}</td>
            <td>{{ nameOf(shipment.receiver) }}</td>
            <td>{{ ids(shipment, 'pending') }}</td>
            <td>{{ ids(shipment, 'disputed') }}</td>
          </tr>
        </tbody>
      </table>
      <p class="muted">
        Until the receiver accepts, {{ account.role }} remains the custodian of pallets in transit.
      </p>
    </template>

    <h3>
      Escrow contract
      <DataLabel kind="on-chain" />
    </h3>
    <div class="stats">
      <div class="stat">
        <span class="label">Total locked</span>
        <span class="value">{{ formatTokens(data.totalLocked) }}</span>
        <span class="hint">Sum of all deposits</span>
      </div>
      <div class="stat">
        <span class="label">Contract token balance</span>
        <span class="value">{{ formatTokens(data.escrowBalance) }}</span>
        <span class="hint">
          {{ data.escrowBalance === data.totalLocked ? 'Equals total locked' : 'At least total locked' }}
        </span>
      </div>
      <div class="stat">
        <span class="label">Open disputes</span>
        <span class="value">{{ openDisputes }}</span>
        <span class="hint">See the Exceptions tab</span>
      </div>
    </div>
  </section>
</template>
