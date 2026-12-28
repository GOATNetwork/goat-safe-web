import { BatchDraftStorage } from '@/services/tx/batch/draft'
import local from '@/services/local-storage/local'
import type { AddedTxsState } from '@/store/addedTxsSlice'
import { useEffect } from 'react'
import { POLLING_INTERVAL } from '@/config/constants'
import { useAppDispatch, useAppSelector } from '@/store'
import { updateApproval } from '@/store/addedTxsSlice'
import { readApproval } from '@/services/tx/approval'
import { txDispatch, TxEvent } from '@/services/tx/txEvents'
import { buildMultisigTxId } from '@/utils/tx-id'
import useSafeInfo from './useSafeInfo'
import { useWeb3ReadOnly } from './wallets/web3'

export const useOnChainApprovals = () => {
  const { safe, safeAddress } = useSafeInfo()
  const { chainId } = safe
  const provider = useWeb3ReadOnly()
  const records = useAppSelector((state) => state.addedTxs[chainId]?.[safeAddress])
  const dispatch = useAppDispatch()

  useEffect(() => {
    if (!provider || !records || !safeAddress) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      let pending = false
      for (const [txKey, record] of Object.entries(records)) {
        if (record.data.nonce < safe.nonce) continue
        for (const approval of Object.values(record.approvals ?? {})) {
          if (stopped) return
          if (approval.status !== 'pending') continue
          pending = true
          try {
            const { status, tracking } = await readApproval(provider, chainId, safeAddress, txKey, approval)
            if (stopped) return
            if (status === 'pending' && !tracking) continue
            dispatch(updateApproval({ chainId, safeAddress, txKey, approval: tracking ?? approval, status }))
            const txId = buildMultisigTxId(safeAddress, txKey)
            if (status === 'confirmed') {
              txDispatch(TxEvent.ONCHAIN_SIGNATURE_SUCCESS, { txId })
              if (approval.draft) {
                const saved = local.getItem<AddedTxsState>('addedTxs')?.[chainId]?.[safeAddress]?.[txKey]
                const confirmed = saved?.approvals?.[approval.owner.toLowerCase()]
                if (
                  confirmed?.txHash === approval.txHash &&
                  confirmed.status === 'confirmed' &&
                  saved?.signatures[approval.owner.toLowerCase()]
                ) {
                  // A newer draft or missing Web Locks must leave the user's copy intact.
                  await new BatchDraftStorage(safeAddress).write(approval.draft, [], true).catch(() => undefined)
                }
              }
            } else if (status !== 'pending') {
              const reason = status === 'replaced' ? 'cancelled or replaced without approval' : status
              txDispatch(TxEvent.SIGNATURE_PROPOSE_FAILED, { txId, error: new Error(reason) })
            }
          } catch {
            // A temporary RPC failure is not a rejection. Retry without resubmitting.
          }
        }
      }
      if (pending && !stopped) timer = setTimeout(poll, POLLING_INTERVAL)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [provider, records, dispatch, chainId, safeAddress, safe.nonce])
}
