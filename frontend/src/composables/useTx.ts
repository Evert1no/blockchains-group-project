import { ref } from 'vue'
import type { Hash, TransactionReceipt } from 'viem'

import type { DemoAccount } from '../services/chain'
import { describeChanges } from '../services/changes'
import { describeError } from '../services/errors'
import { useSession } from './useSession'

export interface TxStep {
  label: string
  send: () => Promise<TransactionReceipt>
}

export interface TxPlan {
  title: string
  signer: DemoAccount
  details: string[]
  steps: TxStep[]
}

export type StepState = 'waiting' | 'sending' | 'confirmed' | 'failed'

export interface TxDialog {
  plan: TxPlan
  phase: 'confirm' | 'running' | 'failed'
  stepStates: StepState[]
  error: string | null
}

export interface ActivityEntry {
  id: number
  time: Date
  signer: string
  title: string
  status: 'pending' | 'confirmed' | 'failed'
  lines: string[]
  hashes: Hash[]
  changes: string[]
}

const dialog = ref<TxDialog | null>(null)
const activity = ref<ActivityEntry[]>([])

const lastConfirmed = ref<ActivityEntry | null>(null)

let settle: ((confirmed: boolean) => void) | null = null
let nextId = 1

function close(result: boolean) {
  dialog.value = null
  settle?.(result)
  settle = null
}

function request(plan: TxPlan): Promise<boolean> {
  if (dialog.value !== null) {
    return Promise.reject(new Error('Another transaction is already in progress.'))
  }
  dialog.value = {
    plan,
    phase: 'confirm',
    stepStates: plan.steps.map(() => 'waiting'),
    error: null,
  }
  return new Promise((resolve) => {
    settle = resolve
  })
}

async function confirm(): Promise<void> {
  const current = dialog.value
  if (current === null || current.phase !== 'confirm') return
  const { data, nameOf, refresh } = useSession()

  current.phase = 'running'
  // The state just before sending, to report afterwards what changed.
  await refresh()
  const before = data.value
  activity.value.unshift({
    id: nextId++,
    time: new Date(),
    signer: current.plan.signer.role,
    title: current.plan.title,
    status: 'pending',
    lines: [],
    hashes: [],
    changes: [],
  })
  // Read the entry back through the reactive array so that updates render.
  const entry = activity.value[0]

  for (const [index, step] of current.plan.steps.entries()) {
    current.stepStates[index] = 'sending'
    try {
      const receipt = await step.send()
      current.stepStates[index] = 'confirmed'
      entry.hashes.push(receipt.transactionHash)
      entry.lines.push(`${step.label}: confirmed in block ${receipt.blockNumber}`)
    } catch (error) {
      const message = describeError(error)
      current.stepStates[index] = 'failed'
      current.phase = 'failed'
      current.error = message
      entry.status = 'failed'
      entry.lines.push(`${step.label}: ${message}`)
      // Earlier steps may have changed state (for example an approval).
      await refresh()
      return
    }
  }

  entry.status = 'confirmed'
  await refresh()
  if (before !== null && data.value !== null) {
    entry.changes = describeChanges(before, data.value, nameOf)
  }
  lastConfirmed.value = entry
  close(true)
}

function dismiss(): void {
  if (dialog.value === null || dialog.value.phase === 'running') return
  close(false)
}

export function useTx() {
  return { dialog, activity, lastConfirmed, request, confirm, dismiss }
}
