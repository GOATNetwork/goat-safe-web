import { useAppSelector } from '@/store'
import useAsync from './useAsync'
import useSafeInfo from './useSafeInfo'
import { selectAddedTxs } from '@/store/addedTxsSlice'
import { isEqual } from 'lodash'
import { describeHistory, verifiedDetails } from '@/services/tx/verifiedDetails'
import {
  partiallyDecodedTransaction,
  enrichTransactionDetailsFromHistory,
  makeTxFromDetails,
} from '@/utils/transactions'
import { buildMultisigTxId, normalizeTxId } from '@/utils/tx-id'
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
  const { data: executedTransactions, loading: executedTransactionsLoading } = useAppSelector(
    (state) => selectTxHistory(state),
    isEqual,
  )

  const [data, error, loading] = useAsync<Array<DetailedTransaction>>(
    async () => {
      if (!executedTransactions) {
        return []
      }

      const results: Array<DetailedTransaction | undefined> = await Promise.all(
        Object.values(executedTransactions)
          .map(async (executedTx) => {
            const txKey = executedTx.safeTxHash.toLowerCase()
            if (normalizeTxId(executedTx.txId) !== buildMultisigTxId(safeAddress, txKey)) return
            const tx = transactions?.[txKey]
            if (tx) {
              try {
                const details = await verifiedDetails(safeAddress, tx, safe, txKey)
                if (enrichTransactionDetailsFromHistory(details, executedTx)) {
                  return { ...makeTxFromDetails(details), details }
                }
              } catch {
                // An unreadable local record must not hide the on-chain history.
              }
            }

            const entry = partiallyDecodedTransaction(executedTx, safeAddress)
            if (executedTx.decodedTxData) describeHistory(entry.details, executedTx.decodedTxData, safe)
            return entry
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
    error: error?.message,
    loading: loading || executedTransactionsLoading,
  }
}

export default useTxHistory
