import type { TokenInfo } from '@uniswap/token-lists'
import { GOAT_MAINNET_CHAIN_ID } from './constants'

const chainId = Number(GOAT_MAINNET_CHAIN_ID)

// Pinned GOAT Mainnet contracts. Use the symbols and precision reported by the
// contracts on chain 2345. Never substitute a different contract by symbol.
export const GOAT_MAINNET_TOKENS: readonly TokenInfo[] = [
  // https://docs.goat.network/docs/build/contracts
  {
    chainId,
    address: '0xbC10000000000000000000000000000000000000',
    name: 'Wrapped Goat Bitcoin',
    symbol: 'WGBTC',
    decimals: 18,
  },
  {
    chainId,
    address: '0xbC10000000000000000000000000000000000001',
    name: 'Goat Network',
    symbol: 'GOATED',
    decimals: 18,
  },
  // https://explorer.goat.network/token/0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA
  {
    chainId,
    address: '0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA',
    name: 'goatUSDC',
    symbol: 'USDC.g',
    decimals: 6,
  },
  // https://explorer.goat.network/token/0x88f811007a7D7440A8ca28b214e7774cf4a7F79f
  {
    chainId,
    address: '0x88f811007a7D7440A8ca28b214e7774cf4a7F79f',
    name: 'goatUSDT',
    symbol: 'USDT.g',
    decimals: 6,
  },
]
