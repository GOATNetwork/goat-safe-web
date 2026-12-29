import { useMemo } from 'react'
import { type TokenInfo } from '@uniswap/token-lists'
import { useAppSelector } from '@/store'
import { useTokenList } from '@/hooks/useTokenList'
import { useCustomTokens } from '@/hooks/useCustomTokens'
import { selectIPFS, selectSettings, TOKEN_LISTS } from '@/store/settingsSlice'
import { useCurrentChain } from '@/hooks/useChains'
import { FEATURES, hasFeature } from '@/utils/chains'
import { DEFAULT_IPFS_GATEWAY, DEFAULT_TOKENLIST_IPNS, GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { GOAT_MAINNET_TOKENS } from '@/config/goatTokens'
import { resolveTokenListUrl } from '@/utils/tokenListUrl'

export function useTokens(): Array<TokenInfo> | undefined {
  const chain = useCurrentChain()
  const customIPFS = useAppSelector(selectIPFS)
  const settings = useAppSelector(selectSettings)

  const selectedTokenListUrl = useMemo(() => {
    if (settings.tokenList === TOKEN_LISTS.TRUSTED) return
    if (settings.tokenList === TOKEN_LISTS.ALL) return DEFAULT_TOKENLIST_IPNS

    return settings.tokenList
  }, [settings.tokenList])

  const tokenListUrl = useMemo(() => {
    if (!selectedTokenListUrl) return
    return resolveTokenListUrl(selectedTokenListUrl, customIPFS || DEFAULT_IPFS_GATEWAY)
  }, [customIPFS, selectedTokenListUrl])

  const isTokenListEnabled = !!chain && !!tokenListUrl && hasFeature(chain, FEATURES.DEFAULT_TOKENLIST)
  const listTokens = useTokenList(tokenListUrl, isTokenListEnabled)
  const customTokens = useCustomTokens()

  const tokens = useMemo(() => {
    const deduplicatedTokens = new Map<string, TokenInfo>()
    for (const token of (isTokenListEnabled && listTokens) || []) {
      if (String(token.chainId) === chain?.chainId) deduplicatedTokens.set(token.address.toLowerCase(), token)
    }
    for (const token of customTokens ?? []) {
      deduplicatedTokens.set(token.address.toLowerCase(), token)
    }
    if (chain?.chainId === GOAT_MAINNET_CHAIN_ID) {
      for (const token of GOAT_MAINNET_TOKENS) {
        const key = token.address.toLowerCase()
        // Keep an explicit custom entry visible at zero balance, but pin its precision.
        const custom = deduplicatedTokens.get(key)?.extensions?.custom
        deduplicatedTokens.set(key, custom ? { ...token, extensions: { custom: true } } : token)
      }
    }

    return Array.from(deduplicatedTokens.values())
  }, [chain?.chainId, isTokenListEnabled, listTokens, customTokens])

  return tokens
}
