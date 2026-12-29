import useAsync from '@/hooks/useAsync'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { invalidPrecision, isTokenDecimals } from '@/utils/tokenAmount'
import { pinnedDecimals, verifyTokenPrecision, unconfirmedPrecision } from '@/utils/tokenPrecision'

type Token = { address: string; decimals: number }

export function useTokenPrecision(token: Token | undefined, chainId: string) {
  const provider = useWeb3ReadOnly()
  const address = token?.address
  const expected = token?.decimals
  const pinned = address ? pinnedDecimals(address, chainId) : undefined
  const [result] = useAsync(() => {
    if (!address || pinned !== undefined || !isTokenDecimals(expected) || !provider) return
    const identity = { address, provider, chainId, expected }
    return verifyTokenPrecision(provider, address, chainId, expected).then(
      () => ({ ...identity, warning: undefined }),
      (error: Error) => ({ ...identity, warning: error.message }),
    )
  }, [provider, address, chainId, expected, pinned])

  const current =
    result &&
    result.provider === provider &&
    result.address === address &&
    result.chainId === chainId &&
    result.expected === expected
  const checking = !!(provider && address && pinned === undefined && isTokenDecimals(expected) && !current)
  let warning: string | undefined
  if (!address || !isTokenDecimals(expected)) warning = invalidPrecision
  else if (pinned !== undefined) warning = pinned === expected ? undefined : invalidPrecision
  else if (current) warning = result.warning
  else warning = checking ? 'Checking token precision…' : unconfirmedPrecision

  const recheck = async () => {
    if (warning || !token) throw new Error(warning)
    await verifyTokenPrecision(provider, token.address, chainId, token.decimals)
  }
  return { warning, checking, recheck }
}
