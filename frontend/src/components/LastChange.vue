<script setup lang="ts">
import { useTx } from '../composables/useTx'

const { lastConfirmed } = useTx()
</script>

<template>
  <div v-if="lastConfirmed !== null" class="last-change" role="status">
    <div class="headline">
      <span class="status held">Confirmed</span>
      <strong>{{ lastConfirmed.signer }}</strong>
      <span>{{ lastConfirmed.title }}</span>
      <button type="button" class="link" @click="lastConfirmed = null">Dismiss</button>
    </div>
    <ul>
      <li v-for="line in lastConfirmed.changes" :key="line">{{ line }}</li>
    </ul>
  </div>
</template>
