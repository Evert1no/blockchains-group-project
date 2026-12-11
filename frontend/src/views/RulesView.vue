<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import DataLabel from '../components/DataLabel.vue'
import { useSession } from '../composables/useSession'
import { cheatAttempts, type CheatAttempt } from '../services/cheats'
import { describeError } from '../services/errors'
import { shortAddress } from '../services/format'
import { callDirectly } from '../services/tx'

const { account, data, deployment, nameOf } = useSession()

const attempts = computed(() =>
  data.value ? cheatAttempts(data.value, account.value, nameOf) : [],
)

type Verdict =
  | { kind: 'refused'; error: string; message: string }
  | { kind: 'accepted' }
  | { kind: 'failed'; message: string }

const verdicts = ref<Record<string, Verdict>>({})
const running = ref<string | null>(null)

const keyOf = (attempt: CheatAttempt) =>
  `${account.value.index}:${attempt.functionName}:${attempt.args.map(String).join(',')}`

function show(value: unknown): string {
  if (typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)) {
    return shortAddress(value as `0x${string}`)
  }
  if (typeof value === 'string' && value.startsWith('0x') && value.length > 20) {
    return `${value.slice(0, 10)}…`
  }
  return typeof value === 'string' ? `"${value}"` : String(value)
}

const signature = (attempt: CheatAttempt) =>
  `${attempt.functionName}(${attempt.args.map(show).join(', ')})`

async function attemptIt(attempt: CheatAttempt) {
  if (deployment.value === null) return
  const key = keyOf(attempt)
  running.value = key
  let verdict: Verdict
  try {
    const result = await callDirectly(
      deployment.value,
      account.value.address,
      attempt.contract,
      attempt.functionName,
      attempt.args,
    )
    verdict = result.rejected
      ? {
          kind: 'refused',
          error: result.revert
            ? `${result.revert.name}(${result.revert.args.map(show).join(', ')})`
            : 'unknown error',
          message: result.message,
        }
      : { kind: 'accepted' }
  } catch (error) {
    verdict = { kind: 'failed', message: describeError(error) }
  }
  verdicts.value = { ...verdicts.value, [key]: verdict }
  running.value = null
}

watch(
  () => account.value.index,
  () => {
    verdicts.value = {}
  },
)
</script>

<template>
  <section v-if="data !== null" class="rules">
    <h2>
      Break the rules
      <DataLabel kind="on-chain" />
    </h2>
    <p>
      The other screens only offer what {{ account.role }} is allowed to do. Here,
      {{ account.role }} can attempt what it is <strong>not</strong> allowed to do. Each attempt
      goes to the contract directly, skipping every check this page makes, and shows the
      contract's own answer.
    </p>
    <p class="muted">
      The node runs the call against the current state, as it would a real transaction. A refused
      call changes nothing, so nothing is signed or stored.
    </p>

    <p v-if="attempts.length === 0" class="muted">Nothing to attempt in the current state.</p>

    <article v-for="attempt in attempts" :key="keyOf(attempt)" class="card attempt">
      <h3>{{ attempt.title }}</h3>
      <p class="muted">{{ attempt.why }}</p>
      <p>
        Call: <code>{{ signature(attempt) }}</code> on the
        {{ attempt.contract === 'escrow' ? 'escrow' : 'token' }} contract, from {{ account.role }}
      </p>
      <button
        type="button"
        :disabled="running !== null"
        :aria-label="`Try: ${attempt.title}`"
        @click="attemptIt(attempt)"
      >
        {{ running === keyOf(attempt) ? 'Asking the contract…' : 'Try it' }}
      </button>

      <template v-for="verdict in [verdicts[keyOf(attempt)]]" :key="verdict?.kind ?? 'none'">
        <div v-if="verdict?.kind === 'refused'" class="verdict refused" role="status">
          <strong>Refused by the contract.</strong>
          <code>{{ verdict.error }}</code>
          <span>{{ verdict.message }}</span>
        </div>
        <div v-else-if="verdict?.kind === 'failed'" class="verdict problem" role="alert">
          <strong>The contract could not be asked.</strong>
          <span>{{ verdict.message }}</span>
        </div>
        <div v-else-if="verdict?.kind === 'accepted'" class="verdict problem" role="alert">
          <strong>The contract would have accepted this call.</strong>
          <span>It was not sent. This attempt should have been refused.</span>
        </div>
      </template>
    </article>
  </section>
</template>
