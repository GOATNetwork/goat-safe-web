import type { Provider } from '@ethersproject/abstract-provider'
import { Contract, constants, utils } from 'ethers'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { GOAT_MAINNET_TOKENS } from '@/config/goatTokens'
import { invalidPrecision, isTokenDecimals } from './tokenAmount'

export const unconfirmedPrecision = 'Could not confirm token precision. Check the network and contract.'

export function pinnedDecimals(address: string, chainId: string) {
  if (chainId !== GOAT_MAINNET_CHAIN_ID) return
  if (address === constants.AddressZero) return 18
  return GOAT_MAINNET_TOKENS.find((token) => token.address.toLowerCase() === address.toLowerCase())?.decimals
}

export function tokenContract(address: string, provider: Provider) {
  // Decode the full word so a malformed result above 255 cannot be truncated to uint8.
  return new Contract(
    address,
    [
      'function decimals() view returns (uint256)',
      'function symbol() view returns (string)',
      'function name() view returns (string)',
      'function supportsInterface(bytes4) view returns (bool)',
    ],
    provider,
  )
}

export async function readTokenPrecision(provider: Provider, address: string, chainId: string) {
  if (!utils.isAddress(address) || String((await provider.getNetwork()).chainId) !== chainId)
    throw new Error(unconfirmedPrecision)
  const token = tokenContract(address, provider)
  const [precision, nft] = await Promise.all([
    token.decimals(),
    token.supportsInterface('0x80ac58cd').catch(() => false),
  ])
  const decimals = precision.toNumber()
  if (nft || !isTokenDecimals(decimals)) throw new Error(unconfirmedPrecision)
  return decimals
}

export function precisionMismatch(decimals: number) {
  return 'The contract reports ' + decimals + ' decimals. Re-add this token in Assets.'
}

export async function verifyTokenPrecision(
  provider: Provider | undefined,
  address: string,
  chainId: string,
  expected: number,
) {
  if (!isTokenDecimals(expected)) throw new Error(invalidPrecision)
  const pinned = pinnedDecimals(address, chainId)
  const actual = pinned ?? (provider && (await readTokenPrecision(provider, address, chainId).catch(() => undefined)))
  if (actual === undefined) throw new Error(unconfirmedPrecision)
  if (actual !== expected) throw new Error(precisionMismatch(actual))
}

export function displaySymbol(symbol: unknown) {
  return typeof symbol === 'string' && /^[a-z0-9._-]{1,24}$/i.test(symbol) ? symbol : undefined
}
