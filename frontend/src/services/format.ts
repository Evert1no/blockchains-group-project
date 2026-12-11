import { formatEther, hexToString, stringToHex, type Address, type Hex } from 'viem'

export const TOKEN_SYMBOL = 'CPT'

export function formatAmount(amount: bigint): string {
  return formatEther(amount)
}

export function formatTokens(amount: bigint): string {
  return `${formatAmount(amount)} ${TOKEN_SYMBOL}`
}

export function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

const MAX_LABEL_LENGTH = 31

export function shipmentLabelError(label: string): string | undefined {
  const trimmed = label.trim()
  if (trimmed.length === 0) return 'Enter a shipment label, for example S1.'
  if (!/^[\x21-\x7e]+$/.test(trimmed)) {
    return 'Use letters, digits and punctuation only, without spaces.'
  }
  if (trimmed.length > MAX_LABEL_LENGTH) {
    return `Use at most ${MAX_LABEL_LENGTH} characters.`
  }
  return undefined
}

export function encodeShipment(label: string): Hex {
  const problem = shipmentLabelError(label)
  if (problem !== undefined) throw new Error(problem)
  return stringToHex(label.trim(), { size: 32 })
}

export function shipmentLabel(shipmentId: Hex): string {
  try {
    const text = hexToString(shipmentId, { size: 32 })
    if (/^[\x21-\x7e]+$/.test(text)) return text
  } catch {
    // Not valid UTF-8; fall through.
  }
  return `${shipmentId.slice(0, 10)}…`
}
