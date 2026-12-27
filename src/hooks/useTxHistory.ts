import { useAppSelector } from '@/store'
import useAsync from './useAsync'
import useSafeInfo from './useSafeInfo'
import { selectAddedTxs } from '@/store/addedTxsSlice'
import { isEqual } from 'lodash'
import { resolveTransaction } from '@/services/tx/resolveTransaction'
import { type DetailedTransaction, isDetailedTransactionListItem } from '@/utils/transaction-guards'
import { selectTxHistory } from '@/store/txHistorySlice'

const useTxHistory = (): {
  data: Array<DetailedTransaction>
  error?: string
  loading: boolean
} => {
  const { safe, safeAddress } = useSafeInfo()
  const { chainId } = safe

  const transactions = useAppSelector((state) => selectAddedTxs(state, chainId, safeAddress), isEqual)
  const {
    data: executedTransactions,
    loading: executedTransactionsLoading,
    error: historyError,
  } = useAppSelector((state) => selectTxHistory(state), isEqual)

  const [data, error, loading] = useAsync<Array<DetailedTransaction>>(
    async () => {
      if (!executedTransactions) {
        return []
      }

      const results: Array<DetailedTransaction | undefined> = await Promise.all(
        Object.values(executedTransactions)
          .map((executedTx) => {
            const txKey = executedTx.safeTxHash.toLowerCase()
            return resolveTransaction(safeAddress, safe, txKey, transactions?.[txKey], executedTx)
          })
          .reverse(),
      )

      return results.filter(isDetailedTransactionListItem)
    },
    [safe, safeAddress, transactions, executedTransactions],
    false,
  )

  return {
    data: data ?? [],
    error: error?.message ?? historyError,
    loading: loading || executedTransactionsLoading,
  }
}

export default useTxHistory
