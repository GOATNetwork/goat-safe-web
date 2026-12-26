import extractTxInfo from '@/services/tx/extractTxInfo'
import type { TransactionDetails } from '@/utils/transaction-guards'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { useMemo } from 'react'

export const useSafeTransactionFromDetails = (txDetails?: TransactionDetails) =>
  useMemo(() => {
    if (!txDetails) return
    const { txParams, signatures } = extractTxInfo(txDetails, txDetails.safeAddress)
    return new EternalSafeTransaction(
      txParams,
      signatures,
      txDetails.detailedExecutionInfo.submittedAt,
      txDetails.contractSignatures,
    )
  }, [txDetails])
