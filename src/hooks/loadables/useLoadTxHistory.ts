import { useEffect } from 'react'
import useAsync, { type AsyncResult } from '../useAsync'
import { Errors, logError } from '@/services/exceptions'
import useSafeInfo from '../useSafeInfo'
import useIntervalCounter from '@/hooks/useIntervalCounter'
import { POLLING_INTERVAL } from '@/config/constants'
import { useMultiWeb3ReadOnly } from '@/hooks/wallets/web3'
import { useAppDispatch } from '@/store'
import { showNotification } from '@/store/notificationsSlice'
import { getSafeContract } from '@/utils/safe-versions'
import type { SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { hexDataSlice, isHexString, type Result } from 'ethers/lib/utils'
import type { providers } from 'ethers'
import { buildMultisigTxId } from '@/utils/tx-id'

export type TxHistoryItem = {
  chainId?: string
  safeAddress?: string
  txId: string
  txHash: string
  safeTxHash: string
  timestamp?: number
  executor?: string
  nonce?: number
  decodedTxData?: SafeTransactionData
}

export type TxHistory = {
  [txId: string]: TxHistoryItem
}

// ExecutionSuccess and ExecutionFailure kept the same event signatures when
// Safe started indexing txHash. Each log must be read using its own layout.
function executionHash({ topics, data }: providers.Log): string | undefined {
  if (topics.length === 1 && isHexString(data, 64)) return hexDataSlice(data, 0, 32)
  if (topics.length === 2 && isHexString(topics[1], 32) && isHexString(data, 32)) return topics[1].toLowerCase()
}

function parseDecodedTxData(decodedTxData: Result, nonce: number): SafeTransactionData {
  const [to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver] = decodedTxData
  return {
    to,
    value: value.toString(),
    data,
    operation,
    safeTxGas: safeTxGas.toString(),
    baseGas: baseGas.toString(),
    gasPrice: gasPrice.toString(),
    gasToken,
    refundReceiver,
    nonce,
  }
}

export const useLoadTxHistory = (): AsyncResult<TxHistory> => {
  const dispatch = useAppDispatch()
  const provider = useMultiWeb3ReadOnly()
  const { safe, safeAddress } = useSafeInfo()
  const { chainId } = safe
  const [pollCount, resetPolling] = useIntervalCounter(POLLING_INTERVAL)

  const [data, error, loading] = useAsync<TxHistory | undefined>(
    async () => {
      if (!safeAddress || !provider) return

      const safeContract = getSafeContract(safeAddress, safe.version, provider)

      if (!safeContract) return

      const success = safeContract.interface.getEventTopic('ExecutionSuccess')
      const failure = safeContract.interface.getEventTopic('ExecutionFailure')
      const logs = await provider.getLogs({
        address: safeAddress,
        topics: [[success, failure]],
        fromBlock: 0,
        toBlock: 'latest',
      })
      const executions = []
      const executionCounts = new Map<string, number>()
      for (const log of logs) {
        if (log.removed || log.address.toLowerCase() !== safeAddress.toLowerCase()) continue
        const topic = log.topics[0]
        if (topic !== success && topic !== failure) continue
        const safeTxHash = executionHash(log)
        if (!safeTxHash) continue
        executionCounts.set(log.transactionHash, (executionCounts.get(log.transactionHash) ?? 0) + 1)
        executions.push({ log, safeTxHash, nonce: executions.length })
      }

      // A failed execution also consumes a nonce, but must never mark a proposal successful.
      const txs = await Promise.all(
        executions
          .filter(({ log }) => log.topics[0] === success)
          .map(async ({ log, safeTxHash, nonce }) => {
            // The event proves execution even if a pruned node can't serve its metadata.
            const [blockResult, txResult] = await Promise.allSettled([
              provider.getBlock(log.blockNumber),
              provider.getTransaction(log.transactionHash),
            ])
            const block = blockResult.status === 'fulfilled' ? blockResult.value : undefined
            const tx = txResult.status === 'fulfilled' ? txResult.value : undefined
            let decodedTxData: SafeTransactionData | undefined
            // A relayer or a nested execution may have unrelated outer calldata.
            if (tx?.to?.toLowerCase() === safeAddress.toLowerCase() && executionCounts.get(log.transactionHash) === 1) {
              try {
                decodedTxData = parseDecodedTxData(
                  safeContract.interface.decodeFunctionData('execTransaction', tx.data),
                  nonce,
                )
              } catch {
                // Retain the execution event even when the call cannot be decoded.
              }
            }
            return {
              chainId,
              safeAddress,
              txId: buildMultisigTxId(safeAddress, safeTxHash),
              txHash: log.transactionHash,
              safeTxHash,
              nonce,
              timestamp: block && Number.isFinite(block.timestamp) ? block.timestamp * 1000 : undefined,
              executor: tx?.from,
              decodedTxData,
            }
          }),
      )

      return txs.reduce((acc, tx) => {
        acc[tx.txId] = tx
        return acc
      }, {} as TxHistory)
    },
    // pollCount deliberately refreshes history even when the Safe is unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chainId, safeAddress, safe.version, provider, pollCount],
    false,
  )

  // Log errors
  useEffect(() => {
    if (!error) return
    dispatch(
      showNotification({
        message:
          'Error fetching transaction history. If you see this error often, please consider using a more stable RPC URL.',
        groupKey: 'fetch-tx-history-error',
        variant: 'error',
        detailedMessage: error.message,
      }),
    )
    logError(Errors._602, error.message)
  }, [error, dispatch])

  // Reset the counter when safe address/chainId changes
  useEffect(() => {
    resetPolling()
  }, [resetPolling, safeAddress, chainId])

  return [data, error, loading]
}

export default useLoadTxHistory
