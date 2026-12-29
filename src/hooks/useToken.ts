import { useEffect } from 'react'
import { isAddress } from 'ethers/lib/utils'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { readTokenPrecision, tokenContract } from '@/utils/tokenPrecision'
import { Errors, logError } from '@/services/exceptions'
import useAsync, { type AsyncResult } from '@/hooks/useAsync'
import { type TokenInfo, TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import { useCurrentChain } from '@/hooks/useChains'

export function useToken(token: string): AsyncResult<Omit<TokenInfo, 'logoUri'>> {
  const chainId = useCurrentChain()?.chainId
  const provider = useWeb3ReadOnly()

  const [data, error, loading] = useAsync(async () => {
    if (!isAddress(token) || !chainId || !provider) return
    const decimals = await readTokenPrecision(provider, token, chainId)
    const contract = tokenContract(token, provider)
    const [symbol, name] = await Promise.all([contract.symbol().catch(() => ''), contract.name().catch(() => '')])
    const info = {
      address: token,
      symbol: symbol || 'Token',
      name: name || symbol || 'Token',
      type: TokenType.ERC20,
      decimals,
    }
    return { info, chainId, provider }
  }, [chainId, token, provider])

  // Log errors
  useEffect(() => {
    if (error) {
      logError(Errors._601, error.message)
    }
  }, [error])

  const current = data && data.chainId === chainId && data.provider === provider && data.info.address === token
  return [current ? data.info : undefined, error, loading]
}
