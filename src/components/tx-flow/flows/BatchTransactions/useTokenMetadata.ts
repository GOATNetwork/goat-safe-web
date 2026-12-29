import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import useAsync from '@/hooks/useAsync'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { displaySymbol, readTokenPrecision, tokenContract } from '@/utils/tokenPrecision'

export function useTokenMetadata(address?: string) {
  const provider = useWeb3ReadOnly()
  const [metadata] = useAsync(async () => {
    if (!address || !provider) return
    const decimals = await readTokenPrecision(provider, address, GOAT_MAINNET_CHAIN_ID)
    const symbol = await tokenContract(address, provider)
      .symbol()
      .catch(() => undefined)
    return { address, provider, decimals, symbol: displaySymbol(symbol) }
  }, [address, provider])
  return {
    metadata: metadata && metadata.address === address && metadata.provider === provider ? metadata : undefined,
  }
}
