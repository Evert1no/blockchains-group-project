export const QR_PREFIX = 'circularpack:pallet:'

export const palletQrText = (palletId: bigint) => `${QR_PREFIX}${palletId}`

export type QrParseResult =
  | { ok: true; palletId: bigint }
  | { ok: false; error: string }

const MAX_DIGITS = 78
const MAX_UINT256 = 2n ** 256n - 1n

export function parsePalletQr(input: string): QrParseResult {
  const text = input.trim()
  if (text === '') return { ok: false, error: 'Nothing was scanned or entered.' }

  let digits: string
  if (text.toLowerCase().startsWith(QR_PREFIX)) {
    digits = text.slice(QR_PREFIX.length)
  } else if (/^\d+$/.test(text)) {
    digits = text
  } else {
    return {
      ok: false,
      error: `This is not a CircularPack pallet code. Expected ${QR_PREFIX}<id>, for example ${QR_PREFIX}7.`,
    }
  }

  if (!/^\d+$/.test(digits) || digits.length > MAX_DIGITS) {
    return { ok: false, error: 'The pallet ID in this code is not a valid number.' }
  }
  const palletId = BigInt(digits)
  if (palletId === 0n) return { ok: false, error: 'Pallet ID 0 is not valid.' }
  if (palletId > MAX_UINT256) {
    return { ok: false, error: 'The pallet ID in this code is not a valid number.' }
  }
  return { ok: true, palletId }
}
