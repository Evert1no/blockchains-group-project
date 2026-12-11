<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { zeroHash, type Hex } from 'viem'

import DataLabel from '../components/DataLabel.vue'
import { useActions } from '../composables/useActions'
import { useScans } from '../composables/useScans'
import { useSession } from '../composables/useSession'
import { useTx } from '../composables/useTx'
import {
  DISPUTE_REASON_LABELS,
  DISPUTE_STATUS_LABELS,
  OUTCOME_LABELS,
  disputesFor,
  evidenceMatches,
  hashEvidence,
  isOpen,
  outcomeEffects,
  parseForfeitAmount,
  reportableTransfers,
  type DisputeView,
} from '../services/disputes'
import { describeError } from '../services/errors'
import { formatAmount, formatTokens, shipmentLabel } from '../services/format'
import { describeScan, isException } from '../services/scans'
import { activeTransferOf } from '../services/selectors'
import {
  DisputeReason,
  Outcome,
  TransferStatus,
  type Transfer,
} from '../types/contracts'

const { account, data, me, nameOf } = useSession()
const { dialog } = useTx()
const { openDispute, resolveDispute } = useActions()
const { scans } = useScans()

const busy = computed(() => dialog.value !== null)
const isOrganisation = computed(() => me.value?.isOrganisation === true)
const isResolver = computed(() => me.value?.isResolver === true)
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

const time = (iso: string) => new Date(iso).toLocaleString()
const shortHash = (hash: Hex) => `${hash.slice(0, 10)}…${hash.slice(-6)}`

async function hashOf(file: File): Promise<Hex> {
  return hashEvidence(new Uint8Array(await file.arrayBuffer()))
}

// ------------------------------------------------ Incorrect deliveries

const exceptionScans = computed(() =>
  scans.value
    .filter((scan) => isException(scan.kind))
    .map((scan) => {
      const transfer =
        scan.kind === 'wrong-destination' && scan.palletId !== null && data.value !== null
          ? activeTransferOf(data.value, BigInt(scan.palletId))
          : undefined
      return {
        scan,
        // Whether the transfer seen at scan time is still the pallet's open transfer.
        stillOpen: transfer !== undefined && transfer.id.toString() === scan.transferId,
      }
    }),
)

// -------------------------------------------------------- Report a problem

const reportable = computed(() =>
  data.value && isOrganisation.value
    ? reportableTransfers(data.value, account.value.address)
    : [],
)

const report = ref<{
  transferId: bigint
  reason: DisputeReason
  fileName: string | null
  evidenceHash: Hex
} | null>(null)

function startReport(transfer: Transfer, reason: DisputeReason) {
  error.value = null
  report.value = { transferId: transfer.id, reason, fileName: null, evidenceHash: zeroHash }
}

async function chooseEvidence(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (report.value === null) return
  if (file === undefined) {
    report.value = { ...report.value, fileName: null, evidenceHash: zeroHash }
    return
  }
  try {
    const evidenceHash = await hashOf(file)
    if (report.value !== null) {
      report.value = { ...report.value, fileName: file.name, evidenceHash }
    }
  } catch (cause) {
    error.value = `The file could not be read: ${describeError(cause)}`
  }
}

async function submitReport() {
  if (report.value === null) return
  const { transferId, reason, evidenceHash } = report.value
  if (await run(() => openDispute(transferId, reason, evidenceHash))) report.value = null
}

// ---------------------------------------------------------------- Disputes

const disputes = computed(() =>
  data.value
    ? disputesFor(data.value, isOrganisation.value ? account.value.address : undefined)
    : [],
)
const openForResolver = computed(() => (isResolver.value ? disputes.value.filter(isOpen) : []))

// -------------------------------------------------------------- Resolution

interface ResolutionForm {
  outcome: Outcome
  amount: string
  verify: { fileName: string; matches: boolean } | null
}

const forms = ref<Record<string, ResolutionForm>>({})

// Give every open dispute a form as soon as it appears.
watch(
  openForResolver,
  (views) => {
    for (const view of views) {
      const key = view.dispute.id.toString()
      if (forms.value[key] === undefined) {
        forms.value[key] = {
          outcome: Outcome.ReturnToSender,
          // A forfeit defaults to the whole locked deposit.
          amount: formatAmount(view.lockedDeposit),
          verify: null,
        }
      }
    }
  },
  { immediate: true },
)

const formFor = (view: DisputeView): ResolutionForm => forms.value[view.dispute.id.toString()]

const amountOf = (view: DisputeView) =>
  parseForfeitAmount(formFor(view).amount, view.lockedDeposit)

function effects(view: DisputeView): string[] {
  const form = formFor(view)
  const amount = amountOf(view)
  return outcomeEffects(
    view,
    form.outcome,
    form.outcome === Outcome.ForfeitToOwner && amount.ok ? amount.amount : 0n,
    nameOf,
  )
}

const canResolve = (view: DisputeView) =>
  !busy.value && (formFor(view).outcome !== Outcome.ForfeitToOwner || amountOf(view).ok)

async function resolve(view: DisputeView) {
  const form = formFor(view)
  const amount = amountOf(view)
  if (form.outcome === Outcome.ForfeitToOwner && !amount.ok) return
  await run(() =>
    resolveDispute(view.dispute.id, form.outcome, amount.ok ? amount.amount : 0n),
  )
}

async function verifyEvidence(view: DisputeView, event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const form = formFor(view)
  if (file === undefined) {
    form.verify = null
    return
  }
  try {
    form.verify = {
      fileName: file.name,
      matches: evidenceMatches(await hashOf(file), view.dispute.evidenceHash),
    }
  } catch (cause) {
    error.value = `The file could not be read: ${describeError(cause)}`
  }
}

// Start clean when the acting account changes.
watch(
  () => account.value.index,
  () => {
    report.value = null
    error.value = null
  },
)
</script>

<template>
  <section v-if="data !== null && me !== null">
    <h2>Exceptions</h2>

    <p v-if="error !== null" class="banner problem" role="alert">{{ error }}</p>

    <!-- Resolver: open disputes to decide -->
    <template v-if="isResolver">
      <h3>
        Disputes waiting for a decision
        <DataLabel kind="on-chain" />
      </h3>
      <p v-if="openForResolver.length === 0" class="muted">No dispute is open.</p>
      <div v-for="view in openForResolver" :key="String(view.dispute.id)" class="card">
        <h4>
          Dispute {{ view.dispute.id }}: pallet {{ view.pallet.id }} reported
          {{ DISPUTE_REASON_LABELS[view.dispute.reason].toLowerCase() }}
        </h4>
        <dl class="facts">
          <dt>Reported by</dt>
          <dd>{{ nameOf(view.dispute.reporter) }} (the intended receiver)</dd>
          <dt>Transfer</dt>
          <dd>
            #{{ view.transfer.id }}, shipment {{ view.shipment }}, from
            {{ nameOf(view.transfer.sender) }} to {{ nameOf(view.transfer.receiver) }}
          </dd>
          <dt>Custodian</dt>
          <dd>{{ nameOf(view.pallet.custodian) }} (the sender, until the dispute is resolved)</dd>
          <dt>Owner</dt>
          <dd>{{ nameOf(view.pallet.owner) }}</dd>
          <dt>Frozen deposit</dt>
          <dd>
            <template v-if="view.depositor !== null">
              {{ formatTokens(view.lockedDeposit) }} locked by {{ nameOf(view.depositor) }}
            </template>
            <template v-else>None. The sender is the owner, so nothing is locked.</template>
          </dd>
          <dt>Evidence hash</dt>
          <dd>
            <code v-if="view.hasEvidence" :title="view.dispute.evidenceHash">
              {{ view.dispute.evidenceHash }}
            </code>
            <template v-else>None attached</template>
          </dd>
        </dl>

        <div v-if="view.hasEvidence" class="verify">
          <label :for="`verify-${view.dispute.id}`">
            Verify file: choose the photo the reporter sent you
          </label>
          <input
            :id="`verify-${view.dispute.id}`"
            type="file"
            @change="verifyEvidence(view, $event)"
          />
          <p v-if="formFor(view).verify !== null" role="status">
            <strong :class="formFor(view).verify!.matches ? 'match' : 'no-match'">
              {{ formFor(view).verify!.matches ? 'MATCH' : 'NO MATCH' }}
            </strong>
            {{
              formFor(view).verify!.matches
                ? `${formFor(view).verify!.fileName} is the file whose hash was recorded when the dispute was opened.`
                : `${formFor(view).verify!.fileName} is not the file whose hash was recorded when the dispute was opened.`
            }}
          </p>
          <p class="muted">The file is hashed in this browser and is not uploaded.</p>
        </div>

        <fieldset>
          <legend>Outcome</legend>
          <label class="radio">
            <input v-model="formFor(view).outcome" type="radio" :value="Outcome.ReturnToSender" />
            <span>
              <strong>{{ OUTCOME_LABELS[Outcome.ReturnToSender] }}</strong>
              The pallet is found at the sender, or the damage is minor and the pallet goes back.
            </span>
          </label>
          <label class="radio">
            <input v-model="formFor(view).outcome" type="radio" :value="Outcome.Reopen" />
            <span>
              <strong>{{ OUTCOME_LABELS[Outcome.Reopen] }}</strong>
              A missing pallet turned up at the receiver.
            </span>
          </label>
          <label class="radio">
            <input v-model="formFor(view).outcome" type="radio" :value="Outcome.ForfeitToOwner" />
            <span>
              <strong>{{ OUTCOME_LABELS[Outcome.ForfeitToOwner] }}</strong>
              The pallet is lost or damaged beyond use.
            </span>
          </label>

          <div v-if="formFor(view).outcome === Outcome.ForfeitToOwner" class="field">
            <label :for="`amount-${view.dispute.id}`">Amount to the owner</label>
            <input
              :id="`amount-${view.dispute.id}`"
              v-model="formFor(view).amount"
              inputmode="decimal"
              autocomplete="off"
              :aria-invalid="!amountOf(view).ok"
            />
            <span v-if="!amountOf(view).ok" class="field-error">
              {{ (amountOf(view) as { error: string }).error }}
            </span>
            <span v-else class="muted">
              In test tokens, from 0 to {{ formatAmount(view.lockedDeposit) }}. The rest goes back
              to the depositor.
            </span>
          </div>
        </fieldset>

        <h4>What this decision does</h4>
        <ul class="summary">
          <li v-for="line in effects(view)" :key="line">{{ line }}</li>
        </ul>
        <button type="button" class="primary" :disabled="!canResolve(view)" @click="resolve(view)">
          Resolve dispute {{ view.dispute.id }}
        </button>
      </div>
    </template>

    <!-- Organisations: report a missing or damaged pallet -->
    <template v-if="isOrganisation">
      <h3>
        Report a missing or damaged pallet
        <DataLabel kind="on-chain" />
      </h3>
      <p class="muted">
        Only the intended receiver can report a pallet, and only while its transfer is pending.
        Reporting opens a dispute instead of accepting. {{ account.role }} deposits nothing for a
        reported pallet and does not become responsible for it.
      </p>
      <p v-if="reportable.length === 0" class="muted">
        No pending transfer is addressed to {{ account.role }}.
      </p>
      <table v-else>
        <thead>
          <tr>
            <th>Pallet</th>
            <th>Transfer</th>
            <th>Shipment</th>
            <th>From</th>
            <th>Report</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="transfer in reportable" :key="String(transfer.id)">
            <td>{{ transfer.palletId }}</td>
            <td>#{{ transfer.id }}</td>
            <td>{{ shipmentLabel(transfer.shipmentId) }}</td>
            <td>{{ nameOf(transfer.sender) }}</td>
            <td>
              <button
                type="button"
                :disabled="busy"
                :aria-label="`Report pallet ${transfer.palletId} as missing`"
                @click="startReport(transfer, DisputeReason.Missing)"
              >
                Missing
              </button>
              <button
                type="button"
                :disabled="busy"
                :aria-label="`Report pallet ${transfer.palletId} as damaged`"
                @click="startReport(transfer, DisputeReason.Damaged)"
              >
                Damaged
              </button>
            </td>
          </tr>
        </tbody>
      </table>

      <form v-if="report !== null" class="card" @submit.prevent="submitReport">
        <h4>
          Report transfer #{{ report.transferId }} as
          {{ DISPUTE_REASON_LABELS[report.reason].toLowerCase() }}
        </h4>
        <div class="field">
          <label for="evidence">Evidence photo (optional)</label>
          <input id="evidence" type="file" accept="image/*" @change="chooseEvidence" />
          <span v-if="report.fileName !== null">
            Hash of {{ report.fileName }}: <code>{{ report.evidenceHash }}</code>
          </span>
          <span v-else class="muted">
            The photo stays on this device. Only its hash is stored on-chain, so the photo cannot be
            swapped later.
          </span>
        </div>
        <p v-if="report.fileName !== null" class="muted">
          Keep the photo and send it to the Resolver by other means. The Resolver can check it
          against this hash.
        </p>
        <button type="submit" class="primary" :disabled="busy">Open dispute</button>
        <button type="button" :disabled="busy" @click="report = null">Cancel</button>
      </form>
    </template>

    <!-- Disputes -->
    <h3>
      {{ isOrganisation ? `Disputes involving ${account.role}` : 'All disputes' }}
      <DataLabel kind="on-chain" />
    </h3>
    <p v-if="disputes.length === 0" class="muted">No disputes have been opened.</p>
    <div v-else class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Dispute</th>
            <th>Pallet</th>
            <th>Reason</th>
            <th>Reported by</th>
            <th>Sender</th>
            <th>Transfer</th>
            <th>Evidence</th>
            <th>Status</th>
            <th>Deposit and outcome</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="view in disputes" :key="String(view.dispute.id)">
            <td>#{{ view.dispute.id }}</td>
            <td>{{ view.pallet.id }}</td>
            <td>{{ DISPUTE_REASON_LABELS[view.dispute.reason] }}</td>
            <td>{{ nameOf(view.dispute.reporter) }}</td>
            <td>{{ nameOf(view.transfer.sender) }}</td>
            <td>#{{ view.transfer.id }}, {{ view.shipment }}</td>
            <td>
              <code v-if="view.hasEvidence" :title="view.dispute.evidenceHash">
                {{ shortHash(view.dispute.evidenceHash) }}
              </code>
              <span v-else class="muted">None</span>
            </td>
            <td>
              <span class="status" :class="isOpen(view) ? 'disputed' : 'held'">
                {{ DISPUTE_STATUS_LABELS[view.dispute.status] }}
              </span>
            </td>
            <td>
              <template v-if="isOpen(view)">
                <template v-if="view.depositor !== null">
                  {{ formatTokens(view.lockedDeposit) }} of {{ nameOf(view.depositor) }} frozen.
                </template>
                <template v-else>No deposit to freeze.</template>
                Waiting for the Resolver.
              </template>
              <template v-else>
                {{ OUTCOME_LABELS[view.dispute.outcome] }}
                <template v-if="view.dispute.outcome === Outcome.ForfeitToOwner">
                  : {{ formatTokens(view.dispute.amountToOwner) }} paid to
                  {{ nameOf(view.pallet.owner) }}, pallet retired
                </template>
                <template v-else-if="view.dispute.outcome === Outcome.Reopen">
                  : transfer
                  {{
                    view.transfer.status === TransferStatus.Pending
                      ? 'is pending again'
                      : view.transfer.status === TransferStatus.Accepted
                        ? 'was then accepted'
                        : view.transfer.status === TransferStatus.Disputed
                          ? 'was then disputed again'
                          : 'was then cancelled'
                  }}
                </template>
                <template v-else>: pallet stayed with {{ nameOf(view.transfer.sender) }}</template>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Local observations -->
    <h3>
      Incorrect deliveries and unexpected pallets
      <DataLabel kind="local" />
    </h3>
    <p class="muted">
      Scans that did not match an expected delivery, recorded by any account in this browser. They
      are not on the chain and are not visible in other browsers. A failed attempt to accept such a
      pallet appears on-chain only as a reverted transaction.
    </p>
    <p v-if="exceptionScans.length === 0" class="muted">No exception has been recorded.</p>
    <div v-else class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Scanned by</th>
            <th>Observation</th>
            <th>What to do</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ scan, stillOpen } in exceptionScans" :key="scan.id">
            <td>{{ time(scan.time) }}</td>
            <td>{{ nameOf(scan.scanner) }}</td>
            <td>{{ describeScan(scan, nameOf) }}</td>
            <td>
              <template v-if="scan.kind === 'wrong-destination' && stillOpen">
                Forward the pallet to {{ nameOf(scan.intendedReceiver!) }}, or
                {{ nameOf(scan.sender!) }} can redirect it by cancelling transfer #{{
                  scan.transferId
                }}
                and creating a new one. A new receiver that is not the owner must provide a
                deposit.
              </template>
              <template v-else-if="scan.kind === 'wrong-destination'">
                Transfer #{{ scan.transferId }} is no longer open. Nothing further is needed.
              </template>
              <template v-else>Check the pallet and its label.</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
