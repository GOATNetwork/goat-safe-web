import type { ConnectedWallet } from '@/hooks/wallets/useOnboard'
import { assertActive } from '@/hooks/wallets/session'
import { watchSubmission, readSubmission, pending } from '../receipts'
import { sendExecution } from './sendExecution'
import type { PreparedExecution } from '../txExecutionAdapter'
import type { PendingApproval } from '../approval'
import type { SafeInfo, TransactionDetails } from '@safe-global/safe-gateway-typescript-sdk'
import type { SafeTransaction, TransactionOptions, TransactionResult } from '@safe-global/safe-core-sdk-types'
import type { EthersError } from '@/utils/ethers-utils'
import { didReprice, didRevert } from '@/utils/ethers-utils'
import type { MultiSendCallOnlyEthersContract } from '@safe-global/protocol-kit'
// import type MultiSendCallOnlyEthersContract from '@safe-global/safe-ethers-lib/dist/src/contracts/MultiSendCallOnly/MultiSendCallOnlyEthersContract'
import { type SpendingLimitTxParams } from '@/components/tx-flow/flows/TokenTransfer/ReviewSpendingLimitTx'
import { getSpendingLimitContract } from '@/services/contracts/spendingLimitContracts'
import type { ContractTransaction, PayableOverrides } from 'ethers'
import type { RequestId } from '@safe-global/safe-apps-sdk'
import { txDispatch, TxEvent } from '../txEvents'
import { getSafeSDKWithSigner, getUncheckedSafeSDK, assertWalletChain, tryOffChainTxSigning } from './sdk'
import { createWeb3 } from '@/hooks/wallets/web3'
import { type OnboardAPI } from '@web3-onboard/core'
import { asError } from '@/services/exceptions/utils'
import type { EternalSafeTransaction } from '@/store/addedTxsSlice'

/**
 * Sign a transaction
 */
export const dispatchTxSigning = async (
  safeTx: SafeTransaction,
  safeVersion: SafeInfo['version'],
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  txId?: string,
  expected?: ConnectedWallet,
): Promise<EternalSafeTransaction | SafeTransaction> => {
  const sdk = await getSafeSDKWithSigner(onboard, chainId, expected)

  let signedTx: EternalSafeTransaction | SafeTransaction | undefined
  try {
    signedTx = await tryOffChainTxSigning(safeTx, safeVersion, sdk)
    if (expected?.revision !== undefined) assertActive(onboard, expected)
  } catch (error) {
    txDispatch(TxEvent.SIGN_FAILED, {
      txId,
      error: asError(error),
    })
    throw error
  }

  txDispatch(TxEvent.SIGNED, { txId })

  return signedTx
}

/**
 * On-Chain sign a transaction
 */
export const dispatchOnChainSigning = async (
  safeTx: SafeTransaction,
  txId: string,
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  expectedOwner: string,
  onSubmitted: (hash: string, pending: PendingApproval) => void,
  expected?: ConnectedWallet,
) => {
  const sdk = await getUncheckedSafeSDK(onboard, chainId, expected)
  const [safeTxHash, owner, address] = await Promise.all([
    sdk.getTransactionHash(safeTx),
    sdk.getEthAdapter().getSignerAddress(),
    sdk.getAddress(),
  ])
  if (
    owner?.toLowerCase() !== expectedOwner.toLowerCase() ||
    txId.toLowerCase() !== `multisig_${address}_${safeTxHash}`.toLowerCase()
  ) {
    throw new Error('Safe transaction or account changed')
  }
  try {
    const result = await sdk.approveTransactionHash(safeTxHash)
    onSubmitted(safeTxHash, { owner, txHash: result.hash })
    txDispatch(TxEvent.ONCHAIN_SIGNATURE_REQUESTED, { txId })
  } catch (err) {
    txDispatch(TxEvent.FAILED, { txId, error: asError(err) })
    throw err
  }
}

/**
 * Execute a transaction
 */
export const dispatchTxExecution = async (
  safeTx: SafeTransaction,
  txOptions: TransactionOptions,
  txId: string,
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  safeAddress: string,
  reviewed?: PreparedExecution,
  expected?: ConnectedWallet,
): Promise<string> => {
  const eventParams = { txId, chainId, safeAddress }

  const previous = readSubmission(chainId, txId)
  if (previous && pending(previous)) throw new Error('An execution is already awaiting verification')
  let result: Awaited<ReturnType<typeof sendExecution>>
  try {
    txDispatch(TxEvent.EXECUTING, eventParams)
    result = await sendExecution(safeTx, txOptions, onboard, { chainId, safeAddress }, reviewed, expected)
  } catch (error) {
    txDispatch(TxEvent.FAILED, { ...eventParams, error: asError(error) })
    throw error
  }
  const { hash, response, submittedBlock } = result
  txDispatch(TxEvent.PROCESSING, { ...eventParams, txHash: hash })
  watchSubmission(
    {
      txId,
      chainId,
      safeAddress,
      version: reviewed?.version ?? '',
      expected: reviewed?.hash ?? txId.split('_')[2],
      hash,
      sender: response.from || reviewed?.request.from || '',
      nonce: response.nonce ?? undefined,
      submittedBlock,
      submittedAt: Date.now(),
      status: 'pending',
      draft: reviewed?.draft,
    },
    response,
  )
  return hash
}

export const dispatchBatchExecution = async (
  txs: TransactionDetails[],
  multiSendContract: MultiSendCallOnlyEthersContract,
  multiSendTxData: string,
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  safeAddress: string,
  overrides?: PayableOverrides,
) => {
  const groupKey = multiSendTxData

  let result: TransactionResult | undefined

  try {
    const wallet = await assertWalletChain(onboard, chainId)

    const provider = createWeb3(wallet.provider)
    result = await multiSendContract.contract.connect(provider.getSigner()).multiSend(multiSendTxData, overrides)

    txs.forEach(({ txId }) => {
      txDispatch(TxEvent.EXECUTING, { txId, groupKey })
    })
  } catch (err) {
    txs.forEach(({ txId }) => {
      txDispatch(TxEvent.FAILED, { txId, error: asError(err), groupKey })
    })
    throw err
  }

  txs.forEach(({ txId }) => {
    txDispatch(TxEvent.PROCESSING, { txId, txHash: result!.hash, groupKey })
  })

  result!.transactionResponse
    ?.wait()
    .then((receipt) => {
      if (didRevert(receipt)) {
        txs.forEach(({ txId }) => {
          txDispatch(TxEvent.REVERTED, {
            txId,
            error: new Error('Transaction reverted by EVM'),
            groupKey,
          })
        })
      } else {
        txs.forEach(({ txId }) => {
          txDispatch(TxEvent.PROCESSED, {
            txId,
            groupKey,
            safeAddress,
          })
        })
      }
    })
    .catch((err) => {
      const error = err as EthersError

      if (didReprice(error)) {
        txs.forEach(({ txId }) => {
          txDispatch(TxEvent.PROCESSED, {
            txId,
            safeAddress,
          })
        })
      } else {
        txs.forEach(({ txId }) => {
          txDispatch(TxEvent.FAILED, {
            txId,
            error: asError(err),
            groupKey,
          })
        })
      }
    })

  return result!.hash
}

export const dispatchSpendingLimitTxExecution = async (
  txParams: SpendingLimitTxParams,
  txOptions: TransactionOptions,
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  safeAddress: string,
) => {
  const id = JSON.stringify(txParams)

  let result: ContractTransaction | undefined
  try {
    const wallet = await assertWalletChain(onboard, chainId)
    const provider = createWeb3(wallet.provider)
    const contract = getSpendingLimitContract(chainId, provider.getSigner())

    result = await contract.executeAllowanceTransfer(
      txParams.safeAddress,
      txParams.token,
      txParams.to,
      txParams.amount,
      txParams.paymentToken,
      txParams.payment,
      txParams.delegate,
      txParams.signature,
      txOptions,
    )
    txDispatch(TxEvent.EXECUTING, { groupKey: id })
  } catch (error) {
    txDispatch(TxEvent.FAILED, { groupKey: id, error: asError(error) })
    throw error
  }

  txDispatch(TxEvent.PROCESSING_MODULE, {
    groupKey: id,
    txHash: result.hash,
  })

  result
    ?.wait()
    .then((receipt) => {
      if (didRevert(receipt)) {
        txDispatch(TxEvent.REVERTED, {
          groupKey: id,
          error: new Error('Transaction reverted by EVM'),
        })
      } else {
        txDispatch(TxEvent.PROCESSED, { groupKey: id, safeAddress })
      }
    })
    .catch((error) => {
      txDispatch(TxEvent.FAILED, { groupKey: id, error: asError(error) })
    })

  return result?.hash
}

export const dispatchSafeAppsTx = async (
  safeTx: SafeTransaction,
  safeAppRequestId: RequestId,
  onboard: OnboardAPI,
  chainId: SafeInfo['chainId'],
  txId?: string,
): Promise<string> => {
  try {
    const sdk = await getSafeSDKWithSigner(onboard, chainId)
    const safeTxHash = await sdk.getTransactionHash(safeTx)
    txDispatch(TxEvent.SAFE_APPS_REQUEST, { safeAppRequestId, safeTxHash, txId })
    return safeTxHash
  } catch (err) {
    txDispatch(TxEvent.SAFE_APPS_REQUEST, {
      safeAppRequestId,
      error: new Error('Failed to obtain the Safe transaction hash'),
      txId,
    })
    throw err
  }
}
