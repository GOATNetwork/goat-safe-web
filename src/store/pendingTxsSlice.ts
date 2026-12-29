import { createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { RootState } from '@/store'
import { sameAddress } from '@/utils/addresses'
import { normalizeTxId } from '@/utils/tx-id'

export enum PendingStatus {
  SIGNING = 'SIGNING',
  SUBMITTING = 'SUBMITTING',
  PROCESSING = 'PROCESSING',
  RELAYING = 'RELAYING',
  INDEXING = 'INDEXING',
}

export type PendingTx = {
  chainId: string
  safeAddress: string
  status: PendingStatus
  txHash?: string
  groupKey?: string
  signerAddress?: string
  taskId?: string
}

export type PendingTxsState = {
  [txId: string]: PendingTx
}

export const normalizePending = (items: PendingTxsState = {}) => {
  const next: PendingTxsState = {}
  for (const [key, entry] of Object.entries(items)) {
    const id = normalizeTxId(key)
    if (!entry || typeof entry.chainId !== 'string' || typeof entry.safeAddress !== 'string') continue
    if (id === key || !Object.prototype.hasOwnProperty.call(next, id)) next[id] = entry
  }
  return next
}

const initialState: PendingTxsState = {}

export const pendingTxsSlice = createSlice({
  name: 'pendingTxs',
  initialState,
  reducers: {
    setPendingTx: (state, action: PayloadAction<PendingTx & { txId: string }>) => {
      const { txId, ...pendingTx } = action.payload
      state[normalizeTxId(txId)] = pendingTx
    },
    clearPendingTx: (state, action: PayloadAction<{ txId: string }>) => {
      const id = normalizeTxId(action.payload.txId)
      for (const key of Object.keys(state)) if (normalizeTxId(key) === id) delete state[key]
    },
  },
})

export const { setPendingTx, clearPendingTx } = pendingTxsSlice.actions

export const selectPendingTxs = (state: RootState): PendingTxsState => {
  return state[pendingTxsSlice.name]
}

export const selectPendingTxById = createSelector(
  [selectPendingTxs, (_: RootState, txId: string) => txId],
  (pendingTxs, txId) => pendingTxs[normalizeTxId(txId)],
)

export const selectPendingTxIdsBySafe = createSelector(
  [selectPendingTxs, (_: RootState, chainId: string, safeAddress: string) => [chainId, safeAddress]],
  (pendingTxs, [chainId, safeAddress]) =>
    Object.keys(pendingTxs).filter(
      (id) => pendingTxs[id].chainId === chainId && sameAddress(pendingTxs[id].safeAddress, safeAddress),
    ),
)
