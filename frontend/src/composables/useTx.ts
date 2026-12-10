import { ref } from 'vue'
import type { Hash, TransactionReceipt } from 'viem'

import type { DemoAccount } from '../services/chain'
import { describeError } from '../services/errors'
import { useSession } from './useSession'

// Every transaction goes through here: the user confirms it in a dialog that
// names the signing account, the steps are sent one after another, and
// success is reported only after each receipt has arrived.

export interface TxStep {
  label: string
  send: () => Promise<TransactionReceipt>
}

export interface TxPlan {
  title: string
  signer: DemoAccount
  /** Lines shown in the confirmation dialog: what will happen and what it costs. */
  details: string[]
  /** One transaction each. A later step runs only if the earlier ones succeeded. */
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
  /** Confirmed step labels with their block numbers, or the failure message. */
  lines: string[]
  hashes: Hash[]
}

const dialog = ref<TxDialog | null>(null)
const activity = ref<ActivityEntry[]>([])

let settle: ((confirmed: boolean) => void) | null = null
let nextId = 1

function close(result: boolean) {
  dialog.value = null
  settle?.(result)
  settle = null
}

/**
 * Opens the confirmation dialog for a plan. Resolves true once every step
 * is mined and succeeded, false if the user cancelled or a step failed.
 */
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

/** The user pressed "Sign and send". */
async function confirm(): Promise<void> {
  const current = dialog.value
  if (current === null || current.phase !== 'confirm') return
  const { refresh } = useSession()

  current.phase = 'running'
  activity.value.unshift({
    id: nextId++,
    time: new Date(),
    signer: current.plan.signer.role,
    title: current.plan.title,
    status: 'pending',
    lines: [],
    hashes: [],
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
  close(true)
}

/** The user cancelled before sending, or dismissed a failure. */
function dismiss(): void {
  if (dialog.value === null || dialog.value.phase === 'running') return
  close(false)
}

export function useTx() {
  return { dialog, activity, request, confirm, dismiss }
}
