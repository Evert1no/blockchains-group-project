import type {
  Abi,
  Address,
  ContractFunctionArgs,
  ContractFunctionName,
  TransactionReceipt,
} from 'viem'

import { escrowAbi, tokenAbi } from '../generated/abi'
import { publicClient, walletFor } from './chain'
import type { Deployment } from './deployment'

type Writes<TAbi extends Abi> = ContractFunctionName<TAbi, 'nonpayable' | 'payable'>
type Args<TAbi extends Abi, TName extends Writes<TAbi>> = ContractFunctionArgs<
  TAbi,
  'nonpayable' | 'payable',
  TName
>

/**
 * Simulates, signs and sends one contract call with a demo account, then
 * waits for the receipt. Resolves only once the transaction is mined and
 * succeeded; a revert at any stage throws.
 *
 * The simulation runs first so that a call that would revert is reported
 * with its contract error and is never sent.
 */
async function send(
  accountIndex: number,
  address: Address,
  abi: Abi,
  functionName: string,
  args: readonly unknown[],
): Promise<TransactionReceipt> {
  const wallet = walletFor(accountIndex)
  const { request } = await publicClient.simulateContract({
    account: wallet.account,
    address,
    abi,
    functionName,
    args,
  })
  const hash = await wallet.writeContract(request)
  const receipt = await publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') {
    throw new Error(`Transaction ${hash} was mined but reverted.`)
  }
  return receipt
}

/** Sends a call to the escrow contract. */
export function escrowWrite<TName extends Writes<typeof escrowAbi>>(
  deployment: Deployment,
  accountIndex: number,
  functionName: TName,
  args: Args<typeof escrowAbi, TName>,
): Promise<TransactionReceipt> {
  return send(
    accountIndex,
    deployment.escrow,
    escrowAbi as Abi,
    functionName,
    args as readonly unknown[],
  )
}

/** Sends a call to the test token contract. */
export function tokenWrite<TName extends Writes<typeof tokenAbi>>(
  deployment: Deployment,
  accountIndex: number,
  functionName: TName,
  args: Args<typeof tokenAbi, TName>,
): Promise<TransactionReceipt> {
  return send(
    accountIndex,
    deployment.token,
    tokenAbi as Abi,
    functionName,
    args as readonly unknown[],
  )
}
