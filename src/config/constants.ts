import chains from './chains'

export const IS_PRODUCTION = process.env.NEXT_PUBLIC_IS_PRODUCTION === 'true'
export const IS_DEV = process.env.NODE_ENV === 'development'

export type DeployableSafeVersion = '1.5.0' | '1.4.1'
export type SupportedSafeVersion = '1.5.0' | '1.4.1' | '1.3.0' | '1.2.0' | '1.1.1'

// Magic numbers
export const POLLING_INTERVAL = 15_000
export const BASE_TX_GAS = 21_000
export const LS_NAMESPACE = 'GOATSAFE__'
export const LATEST_SAFE_VERSION = (process.env.NEXT_PUBLIC_SAFE_VERSION || '1.5.0') as DeployableSafeVersion
export const DEPLOYABLE_SAFE_VERSIONS: DeployableSafeVersion[] = ['1.5.0', '1.4.1']
export const SUPPORTED_SAFE_VERSIONS: SupportedSafeVersion[] = ['1.5.0', '1.4.1', '1.3.0', '1.2.0', '1.1.1']

// GOAT Network
export const GOAT_MAINNET_CHAIN_ID = '2345'
export const DEFAULT_GOAT_RPC_URL = process.env.NEXT_PUBLIC_GOAT_MAINNET_RPC || 'https://rpc.goat.network'
export const ALLOW_CUSTOM_CHAINS = process.env.NEXT_PUBLIC_ALLOW_CUSTOM_CHAINS === 'true'

// Wallets
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WC_PROJECT_ID || ''
export const TREZOR_APP_URL = 'goat.network'
export const TREZOR_EMAIL = 'security@goat.network'

// Safe Token
export const SAFE_TOKEN_ADDRESSES: { [chainId: string]: string } = {
  [chains.eth]: '0x5aFE3855358E112B5647B952709E6165e1c1eEEe',
}

// Safe Apps tags
export enum SafeAppsTag {
  NFT = 'nft',
  TX_BUILDER = 'transaction-builder',
  DASHBOARD_FEATURED = 'dashboard-widgets',
  SAFE_GOVERNANCE_APP = 'safe-governance-app',
  WALLET_CONNECT = 'wallet-connect',
  ONRAMP = 'onramp',
}

// GOAT Safe
export const REPO_URL = 'https://github.com/GOATNetwork/goat-safe-web'
export const REPO_DISCUSSIONS_URL = `${REPO_URL}/issues`
export const REPO_LATEST_RELEASE_URL = `${REPO_URL}/releases/latest`
export const DEFAULT_IPFS_GATEWAY = 'https://dweb.link'
export const DEFAULT_TOKENLIST_IPNS = 'ipns/tokens.uniswap.org'
export const CHAINLIST_URL = 'https://chainlist.org/'
