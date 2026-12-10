<script setup lang="ts">
import { useTx, type StepState } from '../composables/useTx'
import { shortAddress } from '../services/format'
import DataLabel from './DataLabel.vue'

const { dialog, confirm, dismiss } = useTx()

const STEP_TEXT: Record<StepState, string> = {
  waiting: 'Waiting',
  sending: 'Sending, waiting for the receipt…',
  confirmed: 'Confirmed',
  failed: 'Failed',
}
</script>

<template>
  <div v-if="dialog !== null" class="overlay">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="tx-title">
      <h2 id="tx-title">Confirm with wallet</h2>

      <dl>
        <dt>Signer</dt>
        <dd>
          {{ dialog.plan.signer.role }}
          <code :title="dialog.plan.signer.address">
            {{ shortAddress(dialog.plan.signer.address) }}
          </code>
          <DataLabel kind="simulated" />
        </dd>
        <dt>Action</dt>
        <dd>{{ dialog.plan.title }}</dd>
      </dl>

      <ul v-if="dialog.plan.details.length > 0" class="details">
        <li v-for="line in dialog.plan.details" :key="line">{{ line }}</li>
      </ul>

      <h3>
        {{ dialog.plan.steps.length === 1 ? 'Transaction' : `${dialog.plan.steps.length} transactions` }}
      </h3>
      <ol class="steps">
        <li v-for="(step, index) in dialog.plan.steps" :key="step.label" :class="dialog.stepStates[index]">
          <span>{{ step.label }}</span>
          <span v-if="dialog.phase !== 'confirm'" class="state">
            {{ STEP_TEXT[dialog.stepStates[index]] }}
          </span>
        </li>
      </ol>

      <p v-if="dialog.error !== null" class="error" role="alert">{{ dialog.error }}</p>
      <p v-if="dialog.phase === 'failed' && dialog.stepStates.includes('confirmed')" class="note">
        The steps marked Confirmed were mined and remain in effect.
      </p>

      <div class="actions">
        <template v-if="dialog.phase === 'confirm'">
          <button type="button" @click="dismiss">Cancel</button>
          <button type="button" class="primary" @click="confirm">Sign and send</button>
        </template>
        <span v-else-if="dialog.phase === 'running'" role="status">
          Do not close this page. Success is shown only after the receipt arrives.
        </span>
        <button v-else type="button" @click="dismiss">Close</button>
      </div>
    </div>
  </div>
</template>
