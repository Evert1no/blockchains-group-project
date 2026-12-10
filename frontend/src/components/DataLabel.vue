<script setup lang="ts">
// Marks where a piece of data comes from (specification Section 7).
const props = defineProps<{ kind: 'on-chain' | 'local' | 'simulated' }>()

const LABELS = {
  'on-chain': {
    text: 'On-chain',
    title: 'Read from the contracts on the local chain.',
  },
  local: {
    text: 'Local observation',
    title: 'Recorded in this browser only. Not visible in other browsers and not on the chain.',
  },
  simulated: {
    text: 'Simulated',
    title: 'Demo accounts and test tokens with no real value.',
  },
} as const
</script>

<template>
  <span class="data-label" :class="props.kind" :title="LABELS[props.kind].title">
    {{ LABELS[props.kind].text }}
  </span>
</template>
