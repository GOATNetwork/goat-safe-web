import { readSubmission, resumeExecutions, submissionEvent } from '@/services/tx/receipts'
import { useAppDispatch, useAppSelector } from '@/store'
import { clearPendingTx, setPendingTx, selectPendingTxs, PendingStatus } from '@/store/pendingTxsSlice'
import { useEffect, useRef } from 'react'
import { TxEvent, txSubscribe } from '@/services/tx/txEvents'
import useChainId from './useChainId'
import { waitForRelayedTx, waitForTx } from '@/services/tx/txMonitor'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { reconcileHistory, selectTxFromHistory } from '@/store/txHistorySlice'
import { LS_NAMESPACE } from '@/config/constants'
import useSafeInfo from './useSafeInfo'

const pendingStatuses: Partial<Record<TxEvent, PendingStatus | null>> = {
  [TxEvent.SIGNATURE_PROPOSED]: null,
  [TxEvent.EXECUTING]: PendingStatus.SUBMITTING,
  [TxEvent.PROCESSING]: PendingStatus.PROCESSING,
  [TxEvent.PROCESSED]: PendingStatus.INDEXING,
  [TxEvent.RELAYING]: PendingStatus.RELAYING,
  [TxEvent.REVERTED]: null,
  [TxEvent.FAILED]: null,
}

const useTxMonitor = (): void => {
  const chainId = useChainId()
  const pendingTxs = useAppSelector(selectPendingTxs)
  const pendingTxEntriesOnChain = Object.entries(pendingTxs).filter(([, pendingTx]) => pendingTx.chainId === chainId)
  const provider = useWeb3ReadOnly()

  // Prevent `waitForTx` from monitoring the same tx more than once
  const monitoredTxs = useRef<{ [txId: string]: boolean }>({})

  useEffect(() => (provider && chainId ? resumeExecutions(provider, chainId) : undefined), [provider, chainId])

  // Monitor pending transaction mining/validating progress
  useEffect(() => {
    if (!provider || !pendingTxEntriesOnChain) {
      return
    }

    for (const [txId, { txHash, status, taskId, safeAddress }] of pendingTxEntriesOnChain) {
      const isProcessing = status === PendingStatus.PROCESSING && txHash !== undefined
      const isMonitored = monitoredTxs.current[txId]
      const isRelaying = status === PendingStatus.RELAYING && taskId !== undefined

      if (!(isProcessing || isRelaying) || isMonitored) {
        continue
      }

      monitoredTxs.current[txId] = true

      if (isProcessing) {
        if (readSubmission(chainId, txId)) continue
        waitForTx(provider, txId, txHash)
        continue
      }

      if (isRelaying) {
        waitForRelayedTx(taskId, [txId], safeAddress)
      }
    }
    // `provider` is updated when switching chains, re-running this effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider])
}

const useTxPendingStatuses = (): void => {
  const dispatch = useAppDispatch()
  const { safe, safeAddress } = useSafeInfo()
  const { chainId } = safe
  useTxMonitor()
  useEffect(() => {
    const reconcile = () => {
      dispatch(reconcileHistory())
    }
    // Reconcile restored submissions and same-tab receipt updates, including
    // unverified results which intentionally emit no success or failure event.
    reconcile()
    window.addEventListener(submissionEvent, reconcile)
    const onStorage = (event: StorageEvent) => {
      if (event.key?.startsWith(LS_NAMESPACE + 'execution__') || event.key === LS_NAMESPACE + 'pendingTxs')
        dispatch(reconcileHistory())
    }
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(submissionEvent, reconcile)
      window.removeEventListener('storage', onStorage)
    }
  }, [dispatch])

  // Subscribe to pending statuses
  useEffect(() => {
    const unsubFns = Object.entries(pendingStatuses).map(([event, status]) =>
      txSubscribe(event as TxEvent, (detail) => {
        // All pending txns should have a txId
        const txId = 'txId' in detail && detail.txId
        if (!txId) return

        // Clear the pending status if the tx is no longer pending
        const isFinished = status === null
        if (isFinished) {
          dispatch(clearPendingTx({ txId }))
          return
        }

        const sourceChain = ('chainId' in detail && detail.chainId) || chainId
        const sourceSafe = ('safeAddress' in detail && detail.safeAddress) || safeAddress
        // Use the current store, including history loaded before React renders.
        dispatch((send, getState) => {
          const item = selectTxFromHistory(getState(), txId)
          if (item && item.chainId === sourceChain && item.safeAddress?.toLowerCase() === sourceSafe.toLowerCase()) {
            send(reconcileHistory())
            return
          }
          send(
            setPendingTx({
              chainId: sourceChain,
              safeAddress: sourceSafe,
              txId,
              status,
              txHash: 'txHash' in detail ? detail.txHash : undefined,
              groupKey: 'groupKey' in detail ? detail.groupKey : undefined,
              signerAddress: `signerAddress` in detail ? detail.signerAddress : undefined,
              taskId: 'taskId' in detail ? detail.taskId : undefined,
            }),
          )
        })
      }),
    )

    return () => {
      unsubFns.forEach((unsub) => unsub())
    }
  }, [dispatch, chainId, safeAddress])
}

export default useTxPendingStatuses
