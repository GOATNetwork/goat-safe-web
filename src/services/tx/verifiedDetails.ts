import type { SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { getWeb3ReadOnly } from '@/hooks/wallets/web3'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { extractTxDetails } from './extractTxInfo'
import { verifySignatures } from './txExecutionAdapter'
import { check, isMessage, reviewCalls } from './batch/calls'
import { buildMultisigTxId } from '@/utils/tx-id'
import type { TransactionDetails } from '@/utils/transaction-guards'

export async function verifiedDetails(
  safeAddress: string,
  tx: EternalSafeTransaction,
  safe: SafeInfo,
  key: string,
  txId?: string,
): Promise<TransactionDetails> {
  if (safe.chainId !== GOAT_MAINNET_CHAIN_ID) return extractTxDetails(safeAddress, tx, safe, txId)
  const describe = (details: TransactionDetails, version: string) => {
    if (tx.data.operation !== 1) {
      reviewCalls(tx.data, safe.chainId, version)
      return details
    }
    if (isMessage(tx.data, version)) {
      details.isMessageTx = true
      return details
    }
    details.batchCalls = reviewCalls(tx.data, safe.chainId, version)
    if (details.txData) details.txData.trustedDelegateCallTarget = true
    return details
  }
  if (tx.data.nonce < safe.nonce) {
    const details = await extractTxDetails(safeAddress, tx, safe, txId)
    // History may reference a target from an older Safe deployment.
    try {
      return describe(details, safe.version ?? '')
    } catch {
      return details
    }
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
    return describe(details, version)
  } catch (e) {
    const details = await extractTxDetails(safeAddress, new EternalSafeTransaction(tx.data, {}, tx.timestamp), safe, id)
    return { ...details, verificationError: (e as Error).message }
  }
}
