import type { listenerMiddlewareInstance, RootState } from '@/store'
import { txDispatch, TxEvent } from '@/services/tx/txEvents'
import { clearPendingTx, selectPendingTxs } from './pendingTxsSlice'
import { makeLoadableSlice } from './common'
import type { TxHistory, TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'
import { createAction, createSelector, isAnyOf } from '@reduxjs/toolkit'
import { readSubmission } from '@/services/tx/receipts'
import { buildMultisigTxId, normalizeTxId } from '@/utils/tx-id'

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

export const reconcileHistory = createAction('txHistory/reconcile')
export const txHistoryListener = (listenerMiddleware: typeof listenerMiddlewareInstance) => {
  listenerMiddleware.startListening({
    matcher: isAnyOf(txHistorySlice.actions.set, reconcileHistory),
    effect: (action, api) => {
      const state = api.getState()
      const history = txHistorySlice.actions.set.match(action) ? action.payload.data : selectTxHistory(state).data
      if (!history) return
      for (const [key, pendingTx] of Object.entries(selectPendingTxs(state))) {
        const id = normalizeTxId(key)
        const item = findHistoryItem(history, id)
        if (!item?.txId || normalizeTxId(item.txId) !== id) continue
        const { chainId, safeAddress, txHash, groupKey } = pendingTx
        if (
          id.startsWith('multisig_') &&
          (item.chainId !== chainId ||
            item.safeAddress?.toLowerCase() !== safeAddress.toLowerCase() ||
            buildMultisigTxId(safeAddress, item.safeTxHash) !== id)
        )
          continue
        const journal = readSubmission(chainId, id)
        if (journal) {
          if (
            journal.status !== 'success' ||
            journal.chainId !== chainId ||
            journal.safeAddress?.toLowerCase() !== safeAddress.toLowerCase() ||
            normalizeTxId(journal.txId) !== id ||
            journal.expected?.toLowerCase() !== item.safeTxHash.toLowerCase() ||
            (journal.replacement || journal.hash)?.toLowerCase() !== item.txHash.toLowerCase() ||
            (txHash && ![journal.hash, journal.replacement].some((h) => h?.toLowerCase() === txHash.toLowerCase()))
          )
            continue
        } else if (txHash && txHash.toLowerCase() !== item.txHash.toLowerCase()) continue
        // Clear only after validating the attempt. Notification delivery is independent.
        api.dispatch(clearPendingTx({ txId: id }))
        txDispatch(TxEvent.SUCCESS, { ...item, groupKey })
      }
    },
  })
}
