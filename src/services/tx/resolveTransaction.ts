import type { SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'
import type { EternalSafeTransaction } from '@/store/addedTxsSlice'
import type { TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'
import type { DetailedTransaction } from '@/utils/transaction-guards'
import { buildMultisigTxId, normalizeTxId } from '@/utils/tx-id'
import {
  enrichTransactionDetailsFromHistory,
  makeTxFromDetails,
  partiallyDecodedTransaction,
} from '@/utils/transactions'
import { describeHistory, verifiedDetails } from './verifiedDetails'

// History, direct links and Safe Apps must agree on which calls actually executed.
export async function resolveTransaction(
  safeAddress: string,
  safe: SafeInfo,
  key: string,
  local?: EternalSafeTransaction,
  execution?: TxHistoryItem,
): Promise<DetailedTransaction | undefined> {
  const id = buildMultisigTxId(safeAddress, key)
  if (execution && (normalizeTxId(execution.txId) !== id || execution.safeTxHash.toLowerCase() !== key.toLowerCase())) {
    return
  }

  if (local) {
    try {
      const details = await verifiedDetails(safeAddress, local, safe, key, id)
      if (!execution || (!details.verificationError && enrichTransactionDetailsFromHistory(details, execution))) {
        return { ...makeTxFromDetails(details), details }
      }
    } catch (error) {
      if (!execution) throw error
    }
  }

  if (!execution) return
  const entry = partiallyDecodedTransaction(execution, safeAddress)
  if (execution.decodedTxData) describeHistory(entry.details, execution.decodedTxData, safe)
  return entry
}
