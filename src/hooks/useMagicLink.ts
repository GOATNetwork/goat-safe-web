import { transactionKey } from '@/services/tx/txMagicLink'
import { useCallback } from 'react'
import { addOrUpdateTx } from '@/store/addedTxsSlice'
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
      dispatch(addOrUpdateTx({ chainId, safeAddress, tx, txKey }))

      return txKey
    },
    [dispatch, chainId, safeAddress, safeCoreSDK],
  )

  return addOrUpdate
}
