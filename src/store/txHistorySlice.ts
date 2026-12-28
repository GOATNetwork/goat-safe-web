import type { listenerMiddlewareInstance, RootState } from '@/store'
import { txDispatch, TxEvent } from '@/services/tx/txEvents'
import { selectPendingTxs } from './pendingTxsSlice'
import { makeLoadableSlice } from './common'
import type { TxHistory, TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'
import { createSelector } from '@reduxjs/toolkit'
import { readSubmission } from '@/services/tx/receipts'
import { normalizeTxId } from '@/utils/tx-id'

const { slice, selector } = makeLoadableSlice('txHistory', undefined as TxHistory | undefined)

export const txHistorySlice = slice
export const selectTxHistory = selector

export function findHistoryItem(history: TxHistory | undefined, txId: string | undefined): TxHistoryItem | undefined {
  if (!txId || !history) return
  const normalizedTxId = normalizeTxId(txId)
  const exactMatch = history[normalizedTxId] ?? history[txId]
  if (exactMatch) return exactMatch

  // Backwards compatibility for persisted transaction history keys that were not normalized.
  return Object.entries(history).find(([key]) => normalizeTxId(key) === normalizedTxId)?.[1]
}

export const selectTxFromHistory = createSelector(
  [selectTxHistory, (_: RootState, txId: string | undefined) => txId],
  (history, txId) => findHistoryItem(history.data, txId),
)

export const txHistoryListener = (listenerMiddleware: typeof listenerMiddlewareInstance) => {
  listenerMiddleware.startListening({
    actionCreator: txHistorySlice.actions.set,
    effect: (action, listenerApi) => {
      if (!action.payload.data) {
        return
      }

      const pendingTxs = selectPendingTxs(listenerApi.getState())

      for (const item of Object.values(action.payload.data)) {
        if (!item?.txId) {
          continue
        }

        const normalizedTxId = normalizeTxId(item.txId)
        const pendingTx = pendingTxs[normalizedTxId] ?? pendingTxs[item.txId]

        if (pendingTx) {
          const journal = readSubmission(pendingTx.chainId, normalizedTxId)
          if (journal && journal.status !== 'success') continue
          txDispatch(TxEvent.SUCCESS, {
            ...item,
            groupKey: pendingTx.groupKey,
          })
        }
      }
    },
  })
}
