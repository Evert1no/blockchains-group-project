<script setup lang="ts">
import { useSession } from '../composables/useSession'
import { LOCAL_CHAIN_ID, LOCAL_RPC_URL } from '../services/chain'

const { connection, dataError } = useSession()
</script>

<template>
  <div v-if="connection.status === 'connecting'" class="banner info" role="status">
    Connecting to the local chain at {{ LOCAL_RPC_URL }}…
  </div>

  <div v-else-if="connection.status === 'no-node'" class="banner problem" role="alert">
    <strong>The local chain is not running.</strong>
    <p>
      In a terminal, go to the <code>blockchain</code> folder and run
      <code>npm run node</code>. Keep it running, then run <code>npm run seed</code>
      in a second terminal. This page reconnects by itself.
    </p>
  </div>

  <div v-else-if="connection.status === 'wrong-chain'" class="banner problem" role="alert">
    <strong>Wrong chain.</strong>
    <p>
      The node at {{ LOCAL_RPC_URL }} reports chain ID {{ connection.chainId }}. This
      application only works with the local Hardhat chain (ID {{ LOCAL_CHAIN_ID }}),
      and the demo accounts will not sign for any other chain.
    </p>
  </div>

  <div v-else-if="connection.status === 'no-deployment'" class="banner problem" role="alert">
    <strong>No deployment found.</strong>
    <p>
      The local chain is running, but the contracts have not been deployed. In the
      <code>blockchain</code> folder, run <code>npm run seed</code>. This page picks
      it up by itself.
    </p>
  </div>

  <div v-else-if="connection.status === 'stale-deployment'" class="banner problem" role="alert">
    <strong>The local chain was restarted.</strong>
    <p>
      The saved deployment belongs to an earlier run of the node. In the
      <code>blockchain</code> folder, run <code>npm run seed</code> to deploy the
      contracts again.
    </p>
  </div>

  <div v-else-if="dataError !== null" class="banner problem" role="alert">
    <strong>Could not read the contracts.</strong>
    <p>{{ dataError }}</p>
  </div>
</template>
