<script setup lang="ts">
import { useSession } from '../composables/useSession'
import { useTx } from '../composables/useTx'
import { formatTokens, shortAddress } from '../services/format'
import DataLabel from './DataLabel.vue'

const { accounts, account, accountIndex, me, selectAccount } = useSession()
const { dialog } = useTx()

function onChange(event: Event) {
  selectAccount(Number((event.target as HTMLSelectElement).value))
}
</script>

<template>
  <div class="account-switcher">
    <label>
      Acting as
      <select :value="accountIndex" :disabled="dialog !== null" @change="onChange">
        <option v-for="item in accounts" :key="item.index" :value="item.index">
          {{ item.role }}
        </option>
      </select>
    </label>
    <code :title="account.address">{{ shortAddress(account.address) }}</code>
    <DataLabel kind="simulated" />
    <template v-if="me !== null">
      <span class="figure">
        Wallet <strong>{{ formatTokens(me.balance) }}</strong>
      </span>
      <span class="figure">
        Locked <strong>{{ formatTokens(me.locked) }}</strong>
      </span>
      <DataLabel kind="on-chain" />
    </template>
  </div>
</template>
