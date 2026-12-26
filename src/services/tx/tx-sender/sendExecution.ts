import type { SafeTransaction, TransactionOptions, TransactionResult } from '@safe-global/safe-core-sdk-types'
import type { OnboardAPI } from '@web3-onboard/core'
import { BigNumber } from 'ethers'
import { getWeb3ReadOnly } from '@/hooks/wallets/web3'
import { getAssertedChainSigner } from './sdk'
import { prepareExecution, simulateExecution, type PreparedExecution, type SafeScope } from '../txExecutionAdapter'

export const sendExecution = async (
  tx: SafeTransaction,
  options: TransactionOptions,
  onboard: OnboardAPI,
  scope: SafeScope,
  reviewed?: PreparedExecution,
): Promise<TransactionResult> => {
  const provider = getWeb3ReadOnly()
  if (!provider || !reviewed) throw new Error('Review the transaction before executing')
  const signer = await getAssertedChainSigner(onboard, scope.chainId)
  const executor = await signer.getAddress()
  const fresh = await prepareExecution(provider, scope, tx, executor)
  if (fresh.snapshot !== reviewed.snapshot)
    throw new Error('Signatures or Safe state changed. Review the transaction again.')
  if (BigNumber.from(tx.data.value).gt(await provider.getBalance(scope.safeAddress))) {
    throw new Error('Insufficient Safe balance')
  }
  const gasLimit = options.gasLimit ? BigNumber.from(options.gasLimit) : undefined
  if (!(await simulateExecution(provider, fresh, gasLimit))) throw new Error('Safe execution simulation failed')
  if (String(await signer.getChainId()) !== scope.chainId || (await signer.getAddress()) !== executor) {
    throw new Error('Wallet network or account changed')
  }

  // The SDK's executeTransaction would copy the transaction and append approvals
  // after simulation. Send the exact reviewed bytes, including contract offsets.
  const response = await signer.connectUnchecked().sendTransaction({ ...options, ...fresh.request })
  return { hash: response.hash, transactionResponse: response }
}
