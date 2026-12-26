import { useMemo } from 'react'
import type { TransactionDetails } from '@/utils/transaction-guards'
import { useAppSelector } from '@/store'
import { createExistingTx } from '@/services/tx/tx-sender/create'
import useSafeInfo from './useSafeInfo'

export const useSafeTransactionFromDetails = (details?: TransactionDetails) => {
  const {
    safeAddress,
    safe: { chainId },
  } = useSafeInfo()
  const hash = details?.detailedExecutionInfo?.safeTxHash
  const record = useAppSelector((state) => {
    if (!hash || !safeAddress || details?.safeAddress?.toLowerCase() !== safeAddress.toLowerCase()) return
    return state.addedTxs[chainId]?.[safeAddress]?.[hash]
  })
  return useMemo(() => (record ? createExistingTx(record) : undefined), [record])
}
