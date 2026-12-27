import type { SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'
import type { SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { getWeb3ReadOnly } from '@/hooks/wallets/web3'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { extractTxDetails } from './extractTxInfo'
import { verifySignatures } from './txExecutionAdapter'
import { check, reviewStoredCalls } from './batch/calls'
import { buildMultisigTxId } from '@/utils/tx-id'
import type { TransactionDetails } from '@/utils/transaction-guards'

function describeCalls(
  details: TransactionDetails,
  data: SafeTransactionData,
  chainId: string,
  version: string,
  nonce: number,
) {
  const calls = reviewStoredCalls(data, chainId, version, nonce)
  if (data.operation !== 1) return details
  if (!calls.length) {
    details.isMessageTx = true
    return details
  }
  details.batchCalls = calls
  if (details.txData) details.txData.trustedDelegateCallTarget = true
  return details
}

export function describeHistory(details: TransactionDetails, data: SafeTransactionData, safe: SafeInfo) {
  if (safe.chainId !== GOAT_MAINNET_CHAIN_ID) return details
  try {
    return describeCalls(details, data, safe.chainId, safe.version ?? '', safe.nonce)
  } catch {
    // Keep unknown historical calldata visible without marking its target trusted.
    return details
  }
}

export async function verifiedDetails(
  safeAddress: string,
  tx: EternalSafeTransaction,
  safe: SafeInfo,
  key: string,
  txId?: string,
): Promise<TransactionDetails> {
  if (safe.chainId !== GOAT_MAINNET_CHAIN_ID) return extractTxDetails(safeAddress, tx, safe, txId)
  if (tx.data.nonce < safe.nonce) {
    const details = await extractTxDetails(safeAddress, tx, safe, txId)
    return describeHistory(details, tx.data, safe)
  }
  const provider = getWeb3ReadOnly()
  const id = txId ?? buildMultisigTxId(safeAddress, key)
  try {
    if (!provider) throw new Error('Waiting for GOAT RPC')
    const { verified, hash, version, threshold, nonce, quarantined } = await verifySignatures(
      provider,
      { chainId: safe.chainId, safeAddress },
      tx,
    )
    check(
      hash.toLowerCase() === key.toLowerCase() && safe.threshold === threshold && nonce <= tx.data.nonce,
      'Stored transaction or Safe state changed',
    )
    verified.timestamp = tx.timestamp
    const details = await extractTxDetails(safeAddress, verified, safe, id)
    if (quarantined.length) details.signatureIssues = quarantined
    return describeCalls(details, verified.data, safe.chainId, version, nonce)
  } catch (e) {
    const details = await extractTxDetails(safeAddress, new EternalSafeTransaction(tx.data, {}, tx.timestamp), safe, id)
    return { ...details, verificationError: (e as Error).message }
  }
}
