import { constants, utils } from 'ethers'
import { TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import type { TokenInfo } from '@uniswap/token-lists'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { GOAT_MAINNET_TOKENS } from '@/config/goatTokens'
import type { TokenItem } from '@/hooks/loadables/useLoadBalances'
import type { DraftCall } from '@/services/tx/batch/builder'
import type { Provider } from '@ethersproject/abstract-provider'
import { displaySymbol, verifyTokenPrecision } from '@/utils/tokenPrecision'
import { isTokenDecimals, parseTokenAmount } from '@/utils/tokenAmount'
import { integer } from '@/services/tx/batch/calls'
import { decodeKnown } from '@/services/tx/callReview'
import { safeFormatUnits } from '@/utils/formatters'

export type TokenOption = Pick<TokenInfo, 'address' | 'symbol' | 'decimals'> & { balance?: string }

export function tokenOptions(balances: TokenItem[], custom: TokenInfo[] = []) {
  const options = new Map<string, TokenOption>()
  function add({ address, symbol, decimals }: TokenOption, balance?: string) {
    if (!utils.isAddress(address) || address === constants.AddressZero) return
    if (!isTokenDecimals(decimals)) return
    const key = utils.getAddress(address)
    options.set(key, {
      address: key,
      symbol: displaySymbol(symbol) ?? 'Token',
      decimals,
      balance: balance ?? options.get(key)?.balance,
    })
  }
  for (const { tokenInfo, balance, precisionError } of balances) {
    if (tokenInfo.type === TokenType.ERC20) add(tokenInfo, precisionError ? undefined : balance)
  }
  for (const token of custom) {
    if (String(token.chainId) === GOAT_MAINNET_CHAIN_ID) add(token)
  }
  for (const token of GOAT_MAINNET_TOKENS) add(token)
  return options
}

export function convertAmount(input: string, decimals?: number) {
  try {
    if (decimals === undefined) return { units: integer(input) }
    return { units: parseTokenAmount(input, decimals, true).toString() }
  } catch (error) {
    return { error: (error as Error).message }
  }
}

export function readTransfer(row?: DraftCall) {
  if (!row || row.operation !== 0 || row.value !== '0') return
  const decoded = decodeKnown(row.data)
  if (decoded?.signature !== 'transfer(address,uint256)') return
  return { address: row.to, recipient: String(decoded.args[0]), units: decoded.args[1].toString() as string }
}

// Only reuse local formatting (e.g. trailing zeros) if it encodes exactly the saved calldata.
export function displayAmount(units: string, decimals?: number, input?: string) {
  if (decimals === undefined) return units
  if (typeof input === 'string' && convertAmount(input, decimals).units === units) return input
  return safeFormatUnits(units, decimals)
}

// Recheck locally entered decimal amounts once per contract. Raw calls, imported
// Builder rows and manual base units never depend on token metadata.
export async function verifyDraftPrecision(calls: DraftCall[], provider?: Provider) {
  const expected = new Map<string, number>()
  for (const { to, tokenDecimals } of calls) {
    if (tokenDecimals === undefined) continue
    if (expected.has(to) && expected.get(to) !== tokenDecimals)
      throw new Error('Conflicting token precision for ' + to + '. Edit these transfers.')
    expected.set(to, tokenDecimals)
  }
  await Promise.all(
    Array.from(expected, async ([address, decimals]) => {
      try {
        await verifyTokenPrecision(provider, address, GOAT_MAINNET_CHAIN_ID, decimals)
      } catch (error) {
        throw new Error(address + ' · ' + (error as Error).message + ' Check the amount in Edit.')
      }
    }),
  )
}
