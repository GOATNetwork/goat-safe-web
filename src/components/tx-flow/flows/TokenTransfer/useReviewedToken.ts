import { useContext, useEffect, useState } from 'react'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import type { TokenInfo } from '@safe-global/safe-gateway-typescript-sdk'
import useBalances from '@/hooks/useBalances'
import useChainId from '@/hooks/useChainId'
import { useTokenPrecision } from '@/hooks/useTokenPrecision'
import { parseTokenAmount } from '@/utils/tokenAmount'
import { sameAddress } from '@/utils/addresses'
import { SafeTxContext } from '../../SafeTxProvider'

export type ReviewedToken = { tokenInfo: TokenInfo; units: string; recheck: () => Promise<void> }

export function useReviewedToken(params: {
  tokenAddress: string
  amount: string
  tokenDecimals?: number
}): ReviewedToken | { error: string } {
  const { balances, loading } = useBalances()
  const balance = balances.find((item) => sameAddress(item.tokenInfo.address, params.tokenAddress))
  const tokenInfo = balance?.tokenInfo
  const { warning, recheck } = useTokenPrecision(tokenInfo, useChainId())
  if (!tokenInfo) return { error: loading ? 'Loading token…' : 'Token unavailable. Go back and select a token.' }
  if (balance.precisionError) return { error: balance.precisionError }
  if (warning) return { error: warning }
  if (params.tokenDecimals !== tokenInfo.decimals)
    return { error: 'Token precision changed. Go back and check the amount.' }
  try {
    return { tokenInfo, units: parseTokenAmount(params.amount, tokenInfo.decimals).toString(), recheck }
  } catch (error) {
    return { error: (error as Error).message }
  }
}

// Only expose a signing form for the current review. The Safe provider may still
// hold a previous step's transaction or be rebuilding it with a new nonce.
type Build = () => Promise<SafeTransaction | undefined>
export function useBuildTokenTx(build: Build) {
  const { setSafeTx, setSafeTxError } = useContext(SafeTxContext)
  const [completed, setCompleted] = useState<Build>()
  useEffect(() => {
    let active = true
    setSafeTx(undefined)
    setSafeTxError(undefined)
    build()
      .then((tx) => {
        if (!active) return
        if (!tx) throw new Error('Could not build the transaction.')
        setSafeTx(tx)
        setCompleted(() => build)
      })
      .catch((error) => {
        if (!active) return
        setSafeTxError(error)
        setCompleted(() => build)
      })
    return () => {
      active = false
    }
  }, [build, setSafeTx, setSafeTxError])
  return completed === build
}
