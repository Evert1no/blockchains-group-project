<script setup lang="ts">
import { ref } from 'vue'

import { useReset } from '../composables/useReset'
import { useTx } from '../composables/useTx'

const { available, resetting, error, reset } = useReset()
const { dialog } = useTx()

const confirming = ref(false)
const done = ref(false)

async function confirmReset() {
  confirming.value = false
  done.value = await reset()
}
</script>

<template>
  <span v-if="available" class="reset-demo">
    <template v-if="!confirming">
      <button
        type="button"
        class="link"
        :disabled="resetting || dialog !== null"
        @click="((confirming = true), (done = false))"
      >
        {{ resetting ? 'Resetting…' : 'Reset demo' }}
      </button>
      <span v-if="done" role="status">The chain is back in its initial state.</span>
    </template>
    <span v-else role="alertdialog" aria-label="Confirm reset">
      Return the chain to the freshly seeded state? Every transfer, deposit and dispute made since,
      and all scans in this browser, will be discarded.
      <button type="button" class="link" @click="confirmReset">Yes, reset</button>
      <button type="button" class="link" @click="confirming = false">No, keep</button>
    </span>
    <span v-if="error !== null" class="field-error" role="alert">{{ error }}</span>
  </span>
</template>
