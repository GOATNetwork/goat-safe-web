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
  if (safe.chainId !== GOAT_MAINNET_CHAIN_ID || tx.data.nonce < safe.nonce)
    return extractTxDetails(safeAddress, tx, safe, txId)
  const provider = getWeb3ReadOnly()
  const id = txId ?? buildMultisigTxId(safeAddress, key)
  try {
    if (!provider) throw new Error('Waiting for GOAT RPC')
    const { verified, hash, version, threshold, nonce } = await verifySignatures(
      provider,
      { chainId: safe.chainId, safeAddress },
      tx,
    )
    check(
      hash.toLowerCase() === key.toLowerCase() && safe.threshold === threshold && nonce <= tx.data.nonce,
      'Stored transaction or Safe state changed',
    )
    const message = isMessage(tx.data, version)
    if (!message) reviewCalls(tx.data, safe.chainId, version)
    verified.timestamp = tx.timestamp
    const details = await extractTxDetails(safeAddress, verified, safe, id)
    if (details.txData && tx.data.operation === 1 && !message) details.txData.trustedDelegateCallTarget = true
    return details
  } catch (e) {
    const details = await extractTxDetails(safeAddress, new EternalSafeTransaction(tx.data, {}, tx.timestamp), safe, id)
    return { ...details, verificationError: (e as Error).message }
  }
}
