import { describe, expect, it, vi } from 'vitest'
import { encodeErrorResult, parseEther, stringToHex, zeroHash } from 'viem'

import { escrowAbi, tokenAbi } from '../generated/abi'
import {
  DEMO_ACCOUNTS,
  LOCAL_RPC_URL,
  accountByAddress,
  isLocalRpcUrl,
  publicClient,
  verifyLocalChain,
  walletFor,
} from './chain'
import { parseDeployment } from './deployment'
import { revertMessage } from './errors'
import {
  encodeShipment,
  formatTokens,
  shipmentLabel,
  shipmentLabelError,
  shortAddress,
} from './format'

describe('local-chain guard', () => {
  it('accepts only plain-HTTP URLs on this machine', () => {
    expect(isLocalRpcUrl(LOCAL_RPC_URL)).toBe(true)
    expect(isLocalRpcUrl('http://localhost:8545')).toBe(true)
    expect(isLocalRpcUrl('http://[::1]:8545')).toBe(true)

    expect(isLocalRpcUrl('https://mainnet.example.org')).toBe(false)
    expect(isLocalRpcUrl('http://192.168.1.20:8545')).toBe(false)
    expect(isLocalRpcUrl('http://localhost.example.org:8545')).toBe(false)
    expect(isLocalRpcUrl('http://127.0.0.1.example.org')).toBe(false)
    expect(isLocalRpcUrl('https://127.0.0.1:8545')).toBe(false)
    expect(isLocalRpcUrl('not a url')).toBe(false)
  })

  it('refuses to create a signing client before the chain is verified', () => {
    expect(() => walletFor(1)).toThrow(/has not been verified/)
  })
})

describe('repeated chain verification', () => {
  it('allows signing once the node has answered with the local chain ID', async () => {
    const node = vi.spyOn(publicClient, 'getChainId').mockResolvedValue(31337)
    expect(await verifyLocalChain()).toBe(31337)
    expect(walletFor(1).account.address).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
    node.mockRestore()
  })

  it('keeps signing possible while a later check is still waiting for the node', async () => {
    let answer: (chainId: number) => void = () => {}
    const node = vi
      .spyOn(publicClient, 'getChainId')
      .mockResolvedValueOnce(31337)
      .mockReturnValueOnce(new Promise<number>((resolve) => (answer = resolve)))

    await verifyLocalChain()
    const recheck = verifyLocalChain()
    expect(() => walletFor(2)).not.toThrow()

    answer(31337)
    await recheck
    expect(() => walletFor(2)).not.toThrow()
    node.mockRestore()
  })

  it('stops signing when the node reports another chain or cannot be reached', async () => {
    const node = vi.spyOn(publicClient, 'getChainId').mockResolvedValue(31337)
    await verifyLocalChain()

    node.mockResolvedValue(1)
    expect(await verifyLocalChain()).toBe(1)
    expect(() => walletFor(1)).toThrow(/has not been verified/)

    node.mockResolvedValue(31337)
    await verifyLocalChain()
    expect(() => walletFor(1)).not.toThrow()

    node.mockRejectedValue(new Error('connection refused'))
    await expect(verifyLocalChain()).rejects.toThrow('connection refused')
    expect(() => walletFor(1)).toThrow(/has not been verified/)
    node.mockRestore()
  })
})

describe('demo accounts', () => {
  it('are the first five Hardhat development accounts', () => {
    expect(
      DEMO_ACCOUNTS.map((account) => [account.index, account.role, account.address]),
    ).toEqual([
      [0, 'Admin', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'],
      [1, 'Supplier A', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
      [2, 'Retailer B', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'],
      [3, 'Warehouse C', '0x90F79bf6EB2c4f870365E785982E1f101E93b906'],
      [4, 'Dispute Resolver', '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65'],
    ])
  })

  it('can be looked up by address in any letter case', () => {
    expect(accountByAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc')?.role).toBe(
      'Retailer B',
    )
    expect(accountByAddress('0x0000000000000000000000000000000000000001')).toBeUndefined()
  })
})

describe('deployment file', () => {
  const valid = {
    chainId: 31337,
    token: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
    escrow: '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512',
    seededAtBlock: '19',
    deploymentId: '0x2759abb092a9a5c3cbdf7005a30a33f61f0784bbc21b3fe842e6d284f48556d8',
  }

  it('accepts what the seed script writes', () => {
    expect(parseDeployment(valid)).toEqual(valid)
  })

  it('rejects anything else', () => {
    expect(parseDeployment(undefined)).toBeUndefined()
    expect(parseDeployment('<!doctype html>')).toBeUndefined()
    expect(parseDeployment({})).toBeUndefined()
    expect(parseDeployment({ ...valid, chainId: 1 })).toBeUndefined()
    expect(parseDeployment({ ...valid, escrow: '0x1234' })).toBeUndefined()
    expect(parseDeployment({ ...valid, seededAtBlock: 19 })).toBeUndefined()
    expect(parseDeployment({ ...valid, deploymentId: '0x1234' })).toBeUndefined()
  })
})

describe('formatting', () => {
  it('formats token amounts and addresses', () => {
    expect(formatTokens(parseEther('10'))).toBe('10 CPT')
    expect(formatTokens(0n)).toBe('0 CPT')
    expect(formatTokens(parseEther('2.5'))).toBe('2.5 CPT')
    expect(shortAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC')).toBe('0x3C44…93BC')
  })

  it('encodes shipment labels as the scripts do and decodes them back', () => {
    expect(encodeShipment('S1')).toBe(stringToHex('S1', { size: 32 }))
    expect(encodeShipment('  S1 ')).toBe(stringToHex('S1', { size: 32 }))
    expect(shipmentLabel(encodeShipment('S1'))).toBe('S1')
    expect(shipmentLabel(encodeShipment('2026-11-29/B-07'))).toBe('2026-11-29/B-07')
  })

  it('rejects unusable shipment labels', () => {
    expect(shipmentLabelError('S1')).toBeUndefined()
    expect(shipmentLabelError('')).toMatch(/Enter a shipment label/)
    expect(shipmentLabelError('   ')).toMatch(/Enter a shipment label/)
    expect(shipmentLabelError('two words')).toMatch(/without spaces/)
    expect(shipmentLabelError('x'.repeat(32))).toMatch(/at most 31/)
    expect(shipmentLabelError('x'.repeat(31))).toBeUndefined()
    expect(() => encodeShipment('')).toThrow()
  })

  it('shows shipment IDs that are not text as shortened hex', () => {
    expect(
      shipmentLabel('0x9f3c0000000000000000000000000000000000000000000000000000000000ff'),
    ).toBe('0x9f3c0000…')
    expect(shipmentLabel(zeroHash)).toBe('0x00000000…')
  })
})

describe('contract error messages', () => {
  const B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
  const C = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'

  it('explains a wrong-destination accept in terms of the organisations', () => {
    expect(revertMessage({ name: 'NotReceiver', args: [1n, C] })).toBe(
      'Transfer 1 is addressed to another organisation. Warehouse C cannot accept or dispute it.',
    )
  })

  it('explains a missing approval and a low balance with amounts', () => {
    expect(
      revertMessage({ name: 'ERC20InsufficientAllowance', args: [B, 0n, parseEther('10')] }),
    ).toBe(
      'The escrow contract is approved for 0 CPT but needs 10 CPT. Approve the deposit first.',
    )
    expect(
      revertMessage({
        name: 'ERC20InsufficientBalance',
        args: [B, parseEther('9'), parseEther('10')],
      }),
    ).toBe('The wallet holds 9 CPT but 10 CPT are needed for the deposit.')
  })

  it('names the status that blocks an action', () => {
    expect(revertMessage({ name: 'TransferNotPending', args: [18n, 3] })).toBe(
      'Transfer 18 is disputed, not pending.',
    )
    expect(revertMessage({ name: 'PalletNotTransferable', args: [7n, 4] })).toBe(
      'Pallet 7 cannot be sent because it is retired.',
    )
  })

  it('has a message for every error the application can trigger', () => {
    const errorNames = [...escrowAbi, ...tokenAbi]
      .filter((item) => item.type === 'error')
      .map((item) => item.name)
    // Errors of contract features the application never calls.
    const unused = new Set([
      'AccessControlBadConfirmation',
      'SafeERC20FailedOperation',
      'ERC20InvalidApprover',
      'ERC20InvalidReceiver',
      'ERC20InvalidSender',
      'ERC20InvalidSpender',
      'OwnableInvalidOwner',
    ])
    const missing = [...new Set(errorNames)].filter(
      (name) => !unused.has(name) && revertMessage({ name, args: [] }) === undefined,
    )
    expect(missing).toEqual([])
  })

  it('returns undefined for an unknown error', () => {
    expect(revertMessage({ name: 'SomethingElse', args: [] })).toBeUndefined()
  })

  it('finds the custom errors in the generated ABI', () => {
    expect(encodeErrorResult({ abi: escrowAbi, errorName: 'EmptyBatch' })).toMatch(
      /^0x[0-9a-f]{8}$/,
    )
  })
})
