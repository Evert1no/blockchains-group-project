import type {
  Abi,
  Address,
  ContractFunctionArgs,
  ContractFunctionName,
  TransactionReceipt,
} from 'viem'

import { escrowAbi, tokenAbi } from '../generated/abi'
import { publicClient, walletFor } from './chain'
import { decodeRevert, describeError, type Revert } from './errors'
import type { Deployment } from './deployment'

type Writes<TAbi extends Abi> = ContractFunctionName<TAbi, 'nonpayable' | 'payable'>
type Args<TAbi extends Abi, TName extends Writes<TAbi>> = ContractFunctionArgs<
  TAbi,
  'nonpayable' | 'payable',
  TName
>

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

export type DirectCallResult =
  | { rejected: true; revert: Revert | undefined; message: string }
  | { rejected: false }

export async function callDirectly(
  deployment: Deployment,
  from: Address,
  contract: 'escrow' | 'token',
  functionName: string,
  args: readonly unknown[],
): Promise<DirectCallResult> {
  try {
    await publicClient.simulateContract({
      account: from,
      address: contract === 'escrow' ? deployment.escrow : deployment.token,
      abi: (contract === 'escrow' ? escrowAbi : tokenAbi) as Abi,
      functionName,
      args,
    })
    return { rejected: false }
  } catch (error) {
    const revert = decodeRevert(error)
    // Anything that is not a contract refusal, such as an unreachable node, is a real failure.
    if (revert === undefined) throw error
    return { rejected: true, revert, message: describeError(error) }
  }
}
