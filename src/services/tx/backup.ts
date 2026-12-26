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
        const tx = EternalSafeTransaction.fromRecord(record)
        const state = await verifySignatures(provider, { chainId, safeAddress }, tx)
        check(state.hash.toLowerCase() === hash, 'Wrong transaction hash in backup')
        if (!isMessage(tx.data, state.version)) reviewCalls(tx.data, chainId, state.version)
        const prev = queue[hash]
        const prior =
          prev && (await verifySignatures(provider, { chainId, safeAddress }, EternalSafeTransaction.fromRecord(prev)))
        if (prior) check(prior.hash.toLowerCase() === hash, 'Local queue hash differs')
        const saved: StoredSafeTransaction = {
          data: state.verified.data,
          timestamp: prev?.timestamp ?? record.timestamp,
          signatures: {},
          signatureTypes: {},
          contractSignatures: {},
          approvals: prev?.approvals,
          isolated: [...(prev?.isolated ?? [])],
        }
        // Local verified bytes win. Preserve failed checks separately so they
        // can be re-evaluated after a transient RPC failure or owner change.
        for (const [input, checked] of [
          [prev, prior],
          [record, state],
        ] as const) {
          if (!input || !checked) continue
          const source = EternalSafeTransaction.fromRecord(input)
          for (const issue of checked.quarantined) {
            const sig = source.signatures.get(issue.owner)
            if (!sig || saved.isolated!.some((item) => item.owner === issue.owner && item.data === sig.data)) continue
            saved.isolated!.push({ ...issue, data: sig.data, type: source.declaredTypes[issue.owner] })
          }
          for (const [owner, sig] of checked.verified.signatures) {
            if (saved.signatures[owner]) {
              if (
                saved.signatures[owner].toLowerCase() !== sig.data.toLowerCase() &&
                !saved.isolated!.some((item) => item.owner === owner && item.data === sig.data)
              )
                saved.isolated!.push({
                  owner,
                  reason: 'conflict',
                  message: 'Kept the verified local signature',
                  data: sig.data,
                  type: signatureType(sig),
                })
              continue
            }
            const type = signatureType(sig)
            saved.signatures[owner] = sig.data
            saved.signatureTypes![owner] = type
            saved.contractSignatures![owner] = type === 'eip1271'
          }
        }
        if (!saved.isolated?.length) delete saved.isolated
        queue[hash] = saved
      }
      result[chainId][safeAddress] = queue
    }
  }
  return result
}
