import type { ChainInfo, RPC_AUTHENTICATION } from '@safe-global/safe-gateway-typescript-sdk'
import { DEFAULT_GOAT_RPC_URL, GOAT_MAINNET_CHAIN_ID } from './constants'

const NO_AUTHENTICATION = 'NO_AUTHENTICATION' as RPC_AUTHENTICATION

export const GOAT_MAINNET_CHAIN: ChainInfo = {
  chainId: GOAT_MAINNET_CHAIN_ID,
  chainName: 'GOAT Network',
  shortName: 'goat',
  description: 'GOAT Network Bitcoin L2 Mainnet',
  chainLogoUri: '/images/networks/goat.svg',
  l2: true,
  isTestnet: false,
  nativeCurrency: {
    name: 'Bitcoin',
    symbol: 'BTC',
    decimals: 18,
    logoUri: '/images/chains/goat-btc.svg',
  },
  transactionService: '',
  blockExplorerUriTemplate: {
    address: 'https://explorer.goat.network/address/{{address}}',
    txHash: 'https://explorer.goat.network/tx/{{txHash}}',
    api: 'https://explorer.goat.network/api?module={{module}}&action={{action}}&address={{address}}&apiKey={{apiKey}}',
  },
  disabledWallets: ['NONE', 'opera', 'operaTouch', 'safeMobile', 'socialSigner', 'tally', 'trust'],
  ensRegistryAddress: undefined,
  features: [
    'CONTRACT_INTERACTION',
    'EIP1271',
    'EIP1559',
    'ERC721',
    'SAFE_APPS',
    'SAFE_TX_GAS_OPTIONAL',
    'SPENDING_LIMIT',
    'TX_SIMULATION',
  ] as unknown as ChainInfo['features'],
  gasPrice: [],
  publicRpcUri: {
    authentication: NO_AUTHENTICATION,
    value: 'https://rpc.goat.network',
  },
  rpcUri: {
    authentication: NO_AUTHENTICATION,
    value: DEFAULT_GOAT_RPC_URL,
  },
  safeAppsRpcUri: {
    authentication: NO_AUTHENTICATION,
    value: DEFAULT_GOAT_RPC_URL,
  },
  theme: {
    textColor: '#000000',
    backgroundColor: '#FFD800',
  },
} as unknown as ChainInfo

const SUPPORTED_CHAINS: ChainInfo[] = [GOAT_MAINNET_CHAIN]

export const getChainsConfig = (): ChainInfo[] => {
  return SUPPORTED_CHAINS
}

export default getChainsConfig
