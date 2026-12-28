import { transactionKey } from '@/services/tx/txMagicLink'
import { useCallback } from 'react'
import { getWeb3ReadOnly } from '@/hooks/wallets/web3'
import { verifySignatures } from '@/services/tx/txExecutionAdapter'
import { addOrUpdateTx, EternalSafeTransaction } from '@/store/addedTxsSlice'
import { useAppDispatch } from '@/store'
import useChainId from './useChainId'
import useSafeAddress from './useSafeAddress'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { useSafeSDK } from './coreSDK/safeCoreSDK'

export const useAddOrUpdateTx = () => {
  const dispatch = useAppDispatch()
  const chainId = useChainId()
  const safeAddress = useSafeAddress()
  const safeCoreSDK = useSafeSDK()

  const addOrUpdate = useCallback(
    async (tx: SafeTransaction) => {
      if (!safeCoreSDK) return
      const txKey = await transactionKey(tx)
      const previous = dispatch((_, get) => get().addedTxs[chainId]?.[safeAddress]?.[txKey])
      const provider = getWeb3ReadOnly()
      // Existing verified bytes stay authoritative. Re-check only when a
      // new wallet signature competes for an occupied slot.
      const conflict =
        previous &&
        Object.entries(previous.signatures).some(([owner, bytes]) => {
          const next = tx.signatures.get(owner.toLowerCase())
          return next && next.data !== bytes
        })
      const prior =
        conflict && provider
          ? await verifySignatures(provider, { chainId, safeAddress }, EternalSafeTransaction.fromRecord(previous))
          : undefined
      if (prior && prior.hash.toLowerCase() !== txKey.toLowerCase())
        throw new Error('Queue transaction does not match the proposal')
      dispatch((save, get) => {
        if (get().addedTxs[chainId]?.[safeAddress]?.[txKey] !== previous) throw new Error('Queue changed while signing')
        save(addOrUpdateTx({ chainId, safeAddress, tx, txKey, checkedIssues: prior?.quarantined }))
      })

      return txKey
    },
    [dispatch, chainId, safeAddress, safeCoreSDK],
  )

  return addOrUpdate
}
