import { useEffect } from 'react'
import { type TokenInfo, TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import useAsync, { type AsyncResult } from '../useAsync'
import { Errors, logError } from '@/services/exceptions'
import useSafeInfo from '../useSafeInfo'
import { getERC20Balance } from '@/utils/tokens'
import { isTokenDecimals, invalidPrecision } from '@/utils/tokenAmount'
import { pinnedDecimals, precisionMismatch, tokenContract, unconfirmedPrecision } from '@/utils/tokenPrecision'
import type { TokenInfo as ListedToken } from '@uniswap/token-lists'
import type { Provider } from '@ethersproject/abstract-provider'
import { constants } from 'ethers'
import { useTokens } from '@/hooks/useTokens'
import { useMultiWeb3ReadOnly } from '@/hooks/wallets/web3'
import useIntervalCounter from '@/hooks/useIntervalCounter'
import { POLLING_INTERVAL } from '@/config/constants'

export type TokenItem = {
  tokenInfo: TokenInfo
  balance: string
  fiatBalance: string
  fiatConversion: string
  custom?: boolean
  precisionError?: string
}

// Check legacy entries in the same multicall as balanceOf. Never rewrite local data.
async function balancePrecisionError(provider: Provider, token: ListedToken) {
  if (!isTokenDecimals(token.decimals)) return invalidPrecision
  if (token.address === constants.AddressZero || pinnedDecimals(token.address, String(token.chainId)) !== undefined)
    return
  try {
    const decimals = (await tokenContract(token.address, provider).decimals()).toNumber()
    if (!isTokenDecimals(decimals)) return unconfirmedPrecision
    if (decimals !== token.decimals) return precisionMismatch(decimals)
  } catch {
    return unconfirmedPrecision
  }
}

const isTokenItem = (item: TokenItem | undefined): item is TokenItem => {
  return !!item
}

export const useLoadBalances = (): AsyncResult<Array<TokenItem>> => {
  const [pollCount, resetPolling] = useIntervalCounter(POLLING_INTERVAL)
  const { safeAddress } = useSafeInfo()
  const web3ReadOnly = useMultiWeb3ReadOnly()

  const tokens = useTokens()

  const [data, error, loading] = useAsync<Array<TokenItem> | undefined>(
    async () => {
      if (!safeAddress || !tokens || !web3ReadOnly) return

      const balances = await Promise.all(
        tokens.map(async (token) => {
          try {
            const [balance, precisionError] = await Promise.all([
              getERC20Balance(web3ReadOnly, token.address, safeAddress),
              balancePrecisionError(web3ReadOnly, token),
            ])
            return {
              token,
              balance,
              precisionError,
            }
          } catch (_error) {
            return
          }
        }),
      )

      return balances
        .map((entry) => {
          if (!entry) return
          const { token, balance } = entry

          if (token.address !== constants.AddressZero && !token.extensions?.custom && balance.isZero()) {
            return
          }

          return {
            tokenInfo: {
              type: token.address === constants.AddressZero ? TokenType.NATIVE_TOKEN : TokenType.ERC20,
              address: token.address,
              decimals: token.decimals,
              logoUri: token.logoURI,
              name: token.name,
              symbol: token.symbol,
            },
            balance: balance?.toString() ?? '0',
            fiatBalance: '',
            fiatConversion: '',
            custom: token.extensions?.custom ?? false,
            ...(entry.precisionError && { precisionError: entry.precisionError }),
          } as TokenItem
        })
        .filter(isTokenItem)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pollCount, safeAddress, tokens, web3ReadOnly],
    false,
  )

  useEffect(() => {
    resetPolling()
  }, [resetPolling, safeAddress, tokens])

  // Log errors
  useEffect(() => {
    if (error) {
      logError(Errors._601, error.message)
    }
  }, [error])

  return [data, error, loading]
}

export default useLoadBalances
