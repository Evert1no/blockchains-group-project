<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

import { QR_PREFIX } from '../services/qr'

const emit = defineEmits<{ scan: [text: string] }>()

const REPEAT_GUARD_MS = 3_000

const video = ref<HTMLVideoElement | null>(null)
const cameraOn = ref(false)
const starting = ref(false)
const cameraError = ref<string | null>(null)
const manual = ref('')

// The library type is only needed while the camera runs; it is loaded on demand.
let scanner: { stop(): void; destroy(): void } | null = null
let lastText = ''
let lastTime = 0

function report(text: string) {
  // A code held in front of the camera is read many times per second.
  const now = Date.now()
  if (text === lastText && now - lastTime < REPEAT_GUARD_MS) return
  lastText = text
  lastTime = now
  emit('scan', text)
}

async function startCamera() {
  if (video.value === null || starting.value) return
  starting.value = true
  cameraError.value = null
  try {
    const { default: QrScanner } = await import('qr-scanner')
    const instance = new QrScanner(video.value, (result) => report(result.data), {
      returnDetailedScanResult: true,
      highlightScanRegion: true,
      maxScansPerSecond: 5,
    })
    await instance.start()
    scanner = instance
    cameraOn.value = true
  } catch (error) {
    scanner = null
    cameraOn.value = false
    cameraError.value = `The camera could not be started (${
      error instanceof Error ? error.message : String(error)
    }). Check that a camera is connected and that the browser may use it, or enter the pallet ID by hand.`
  } finally {
    starting.value = false
  }
}

function stopCamera() {
  scanner?.stop()
  scanner?.destroy()
  scanner = null
  cameraOn.value = false
}

function submitManual() {
  const text = manual.value.trim()
  if (text === '') return
  // Manual entry is deliberate, so the repeat guard does not apply.
  lastText = ''
  emit('scan', text)
  manual.value = ''
}

onBeforeUnmount(stopCamera)
</script>

<template>
  <div class="scanner">
    <div class="camera">
      <video v-show="cameraOn" ref="video" muted playsinline></video>
      <button v-if="!cameraOn" type="button" :disabled="starting" @click="startCamera">
        {{ starting ? 'Starting camera…' : 'Scan with camera' }}
      </button>
      <button v-else type="button" @click="stopCamera">Stop camera</button>
    </div>
    <p v-if="cameraError !== null" class="field-error" role="alert">{{ cameraError }}</p>

    <form class="manual" @submit.prevent="submitManual">
      <label for="manual-pallet">Or enter a pallet ID</label>
      <input
        id="manual-pallet"
        v-model="manual"
        autocomplete="off"
        inputmode="numeric"
        :placeholder="`7 or ${QR_PREFIX}7`"
      />
      <button type="submit" :disabled="manual.trim() === ''">Add</button>
    </form>
  </div>
</template>
