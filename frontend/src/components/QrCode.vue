<script setup lang="ts">
import QRCode from 'qrcode'
import { computed } from 'vue'

const props = withDefaults(defineProps<{ text: string; size?: number }>(), { size: 120 })

const QUIET_ZONE = 4

const code = computed(() => {
  const { modules } = QRCode.create(props.text, { errorCorrectionLevel: 'M' })
  let path = ''
  for (let row = 0; row < modules.size; row++) {
    for (let column = 0; column < modules.size; column++) {
      if (modules.data[row * modules.size + column]) {
        path += `M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`
      }
    }
  }
  return { path, extent: modules.size + 2 * QUIET_ZONE }
})
</script>

<template>
  <svg
    class="qr-code"
    role="img"
    :aria-label="`QR code for ${props.text}`"
    :width="props.size"
    :height="props.size"
    :viewBox="`0 0 ${code.extent} ${code.extent}`"
    shape-rendering="crispEdges"
  >
    <rect :width="code.extent" :height="code.extent" fill="#ffffff" />
    <path :d="code.path" fill="#000000" />
  </svg>
</template>
