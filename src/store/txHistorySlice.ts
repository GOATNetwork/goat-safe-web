import type { listenerMiddlewareInstance, RootState } from '@/store'
import { txDispatch, TxEvent } from '@/services/tx/txEvents'
import { clearPendingTx, selectPendingTxs } from './pendingTxsSlice'
import { makeLoadableSlice } from './common'
import type { TxHistory, TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'
import { createAction, createSelector, isAnyOf } from '@reduxjs/toolkit'
import { readSubmission, type Submission } from '@/services/tx/receipts'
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

function matchesAttempt(journal: Submission, txHash: string) {
  return [journal.hash, journal.replacement].some((hash) => hash?.toLowerCase() === txHash.toLowerCase())
}

export const reconcileHistory = createAction('txHistory/reconcile')
export const txHistoryListener = (listenerMiddleware: typeof listenerMiddlewareInstance) => {
  listenerMiddleware.startListening({
    matcher: isAnyOf(txHistorySlice.actions.set, reconcileHistory),
    effect: (action, api) => {
      const state = api.getState()
      const history = txHistorySlice.actions.set.match(action) ? action.payload.data : selectTxHistory(state).data
      for (const [key, pendingTx] of Object.entries(selectPendingTxs(state))) {
        const id = normalizeTxId(key)
        const { chainId, safeAddress, txHash, groupKey } = pendingTx
        const journal = readSubmission(chainId, id)
        const multisig = id.startsWith('multisig_')
        const scoped =
          journal &&
          journal.chainId === chainId &&
          journal.safeAddress?.toLowerCase() === safeAddress.toLowerCase() &&
          normalizeTxId(journal.txId) === id &&
          (!multisig || buildMultisigTxId(safeAddress, journal.expected) === id)
        // Verification can stop before any history is available. Keep the journal
        // for manual verification and never unlock a newer attempt with the old result.
        if (journal?.status === 'unverified' && scoped && txHash && matchesAttempt(journal, txHash)) {
          api.dispatch(clearPendingTx({ txId: id }))
          continue
        }
        const item = findHistoryItem(history, id)
        if (!item?.txId || !item.txHash || normalizeTxId(item.txId) !== id) continue
        if (
          multisig &&
          (item.chainId !== chainId ||
            item.safeAddress?.toLowerCase() !== safeAddress.toLowerCase() ||
            buildMultisigTxId(safeAddress, item.safeTxHash) !== id)
        )
          continue

        // ExecutionSuccess settles the proposal for every executor. Only wait
        // if this is our own receipt and its verification is still in flight.
        if (journal?.status === 'pending' && scoped && matchesAttempt(journal, item.txHash)) continue
        api.dispatch(clearPendingTx({ txId: id }))

        const localSuccess = journal
          ? scoped &&
            journal.status === 'success' &&
            journal.expected?.toLowerCase() === item.safeTxHash.toLowerCase() &&
            (journal.replacement || journal.hash)?.toLowerCase() === item.txHash.toLowerCase() &&
            (!txHash || matchesAttempt(journal, txHash))
          : txHash
          ? txHash.toLowerCase() === item.txHash.toLowerCase()
          : !multisig
        if (localSuccess) txDispatch(TxEvent.SUCCESS, { ...item, groupKey })
      }
    },
  })
}
