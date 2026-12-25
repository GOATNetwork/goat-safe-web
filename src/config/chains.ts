import { networks } from '@safe-global/protocol-kit/dist/src/utils/eip-3770/config'
/**
 * A static shortName<->chainId dictionary
 * E.g.:
 *
 * {
 *   eth: '1',
 *   gor: '5',
 *   ...
 * }
 */
type Chains = Record<string, string>

if (!networks.some((network) => network.chainId === 2345)) {
  networks.push({ chainId: 2345, shortName: 'goat' })
}

const chains = networks.reduce<Chains>((result, { shortName, chainId }) => {
  result[shortName] = chainId.toString()
  return result
}, {})

// Keep Sonic and GOAT available across EIP-3770 shortName lookups.
chains.sonic = '146'
chains.goat = '2345'

const ChainLogos = {
  [chains.goat]: '/images/networks/goat.svg',
  [chains.eth]: '/images/networks/mainnet.svg',
  [chains.bnb]: '/images/networks/bnb.svg',
  [chains.oeth]: '/images/networks/optimism.svg',
  [chains.gno]: '/images/networks/gno.png',
  [chains.matic]: '/images/networks/polygon.svg',
  [chains.aurora]: '/images/networks/aurora.svg',
  [chains.base]: '/images/networks/base.svg',
  [chains.zkevm]: '/images/networks/polygon.svg',
  [chains.zksync]: '/images/networks/zksync.svg',
  [chains.celo]: '/images/networks/celo.svg',
  [chains.arb1]: '/images/networks/arb.svg',
  [chains.avax]: '/images/networks/avax.svg',
  [chains.sonic]: '/images/networks/sonic.svg',
  [chains.sep]: '/images/networks/sep.png',
}

export const getChainLogo = (chainId: string, backup?: string) => {
  if (!ChainLogos[chainId]) {
    return backup || '/images/networks/unknown.png'
  }
  return ChainLogos[chainId]
}

export default chains
