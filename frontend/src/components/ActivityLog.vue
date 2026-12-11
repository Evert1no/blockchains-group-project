<script setup lang="ts">
import { useTx } from '../composables/useTx'

const { activity } = useTx()

const STATUS_TEXT = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  failed: 'Failed',
} as const
</script>

<template>
  <section class="activity">
    <h2>Transactions sent from this browser</h2>
    <p v-if="activity.length === 0" class="muted">
      None yet. A transaction is listed as Confirmed only after its receipt has arrived.
    </p>
    <ul v-else>
      <li v-for="entry in activity" :key="entry.id" :class="entry.status">
        <div class="headline">
          <span class="status">{{ STATUS_TEXT[entry.status] }}</span>
          <strong>{{ entry.signer }}</strong>
          <span>{{ entry.title }}</span>
          <time>{{ entry.time.toLocaleTimeString() }}</time>
        </div>
        <ul v-if="entry.lines.length > 0">
          <li v-for="line in entry.lines" :key="line">{{ line }}</li>
        </ul>
        <ul v-if="entry.changes.length > 0" class="changes">
          <li v-for="line in entry.changes" :key="line">{{ line }}</li>
        </ul>
      </li>
    </ul>
  </section>
</template>
