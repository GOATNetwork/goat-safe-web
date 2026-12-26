import { utils, type providers } from 'ethers'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { type AddedTxsState, EternalSafeTransaction, type StoredSafeTransaction } from '@/store/addedTxsSlice'
import { check, address, reviewCalls, isMessage } from './batch/calls'
import { verifySignatures, signatureType } from './txExecutionAdapter'

export async function verifyBackup(
  provider: providers.Provider | undefined,
  source: AddedTxsState,
  current: AddedTxsState,
) {
  const result = { ...current }
  for (const [chainId, safes] of Object.entries(source)) {
    if (!provider || chainId !== GOAT_MAINNET_CHAIN_ID)
      throw new Error('A GOAT connection is required to verify this queue.')
    result[chainId] = { ...current[chainId] }
    for (const [rawAddress, transactions] of Object.entries(safes)) {
      const safeAddress = address(rawAddress)
      const queue = { ...result[chainId][safeAddress] }
      for (const [key, record] of Object.entries(transactions)) {
        check(utils.isHexString(key, 32), 'Invalid queue key')
        const hash = key.toLowerCase()
        const tx = new EternalSafeTransaction(
          record.data,
          record.signatures,
          record.timestamp,
          record.contractSignatures,
          record.signatureTypes,
        )
        const state = await verifySignatures(provider, { chainId, safeAddress }, tx)
        check(state.hash.toLowerCase() === hash, 'Wrong transaction hash in backup')
        if (!isMessage(tx.data, state.version)) reviewCalls(tx.data, chainId, state.version)
        const prev = queue[hash]
        const saved: StoredSafeTransaction = {
          data: state.verified.data,
          timestamp: prev?.timestamp ?? record.timestamp,
          signatures: { ...prev?.signatures },
          signatureTypes: { ...prev?.signatureTypes },
          contractSignatures: { ...prev?.contractSignatures },
          approvals: prev?.approvals,
        }
        for (const [owner, sig] of state.verified.signatures) {
          const existing = Object.keys(saved.signatures).find((k) => k.toLowerCase() === owner)
          if (existing) {
            check(
              saved.signatures[existing].toLowerCase() === sig.data.toLowerCase(),
              'Conflicting signature for ' + owner,
            )
            continue
          }
          const type = signatureType(sig)
          saved.signatures[owner] = sig.data
          saved.signatureTypes![owner] = type
          saved.contractSignatures![owner] = type === 'eip1271'
        }
        queue[hash] = saved
      }
      result[chainId][safeAddress] = queue
    }
  }
  return result
}
