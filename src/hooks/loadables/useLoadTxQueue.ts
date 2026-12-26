import { useEffect } from 'react'
import useAsync, { type AsyncResult } from '../useAsync'
import { Errors, logError } from '@/services/exceptions'
import useSafeInfo from '../useSafeInfo'
import { useAppSelector } from '@/store'
import { type DetailedTransaction, isDetailedTransactionListItem } from '@/utils/transaction-guards'
import { selectAddedTxs } from '@/store/addedTxsSlice'
import { verifiedDetails } from '@/services/tx/verifiedDetails'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { isEqual } from 'lodash'
import { makeTxFromDetails } from '@/utils/transactions'
import { selectTxHistory } from '@/store/txHistorySlice'

export const useLoadTxQueue = (): AsyncResult<Array<DetailedTransaction>> => {
  const { safe, safeAddress } = useSafeInfo()
  const { chainId } = safe
  const provider = useWeb3ReadOnly()

  const transactions = useAppSelector((state) => selectAddedTxs(state, chainId, safeAddress), isEqual)
  const { data: executedTransactions, loading: executedTransactionsLoading } = useAppSelector(
    (state) => selectTxHistory(state),
    isEqual,
  )

  const [data, error, loading] = useAsync<Array<DetailedTransaction> | undefined>(
    async () => {
      if (!transactions || !executedTransactions || !safeAddress || !safe || (chainId === '2345' && !provider)) {
        return
      }

      const results = await Promise.all(
        Object.entries(transactions)
          .filter(([, tx]) => tx.data.nonce >= safe.nonce)
          .map(async ([key, tx]) => {
            const details = await verifiedDetails(safeAddress, tx, safe, key)

            const executedTransaction = executedTransactions[details.txId]
            if (executedTransaction) return

            const transaction = makeTxFromDetails(details)

            return {
              ...transaction,
              details,
            }
          }),
      )

      return results.filter(isDetailedTransactionListItem).sort((a, b) => {
        return a.details.detailedExecutionInfo.nonce - b.details.detailedExecutionInfo.nonce
      })
    },
    [safe, safeAddress, transactions, executedTransactions, provider, chainId],
    false,
  )

  useEffect(() => {
    if (error) {
      logError(Errors._603, error.message)
    }
  }, [error])

  return [data, error, loading || executedTransactionsLoading]
}

export default useLoadTxQueue
