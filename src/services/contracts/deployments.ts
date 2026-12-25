import semverSatisfies from 'semver/functions/satisfies'
import {
  getSafeSingletonDeployment,
  getSafeL2SingletonDeployment,
  getMultiSendDeployment,
  getMultiSendCallOnlyDeployment,
  getFallbackHandlerDeployment,
  getCompatibilityFallbackHandlerDeployment,
  getProxyFactoryDeployment,
  getSignMessageLibDeployment,
  getCreateCallDeployment,
  getSimulateTxAccessorDeployment,
} from '@safe-global/safe-deployments'
import type { SingletonDeployment, DeploymentFilter } from '@safe-global/safe-deployments'
import type { ChainInfo, SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'

import { GOAT_MAINNET_CHAIN_ID, LATEST_SAFE_VERSION, type DeployableSafeVersion } from '@/config/constants'

export const getGoatCanonicalDeployments = (
  version: DeployableSafeVersion | string = LATEST_SAFE_VERSION,
  chainId: string = GOAT_MAINNET_CHAIN_ID,
) => {
  const [cleanVersion] = version.split('+')
  const filter: DeploymentFilter = { network: chainId, version: cleanVersion }
  return {
    safeL2Singleton: getSafeL2SingletonDeployment(filter),
    safeL1Singleton: getSafeSingletonDeployment(filter),
    proxyFactory: getProxyFactoryDeployment(filter),
    multiSend: getMultiSendDeployment(filter),
    multiSendCallOnly: getMultiSendCallOnlyDeployment(filter),
    fallbackHandler: getCompatibilityFallbackHandlerDeployment(filter),
    signMessageLib: getSignMessageLibDeployment(filter),
    createCall: getCreateCallDeployment(filter),
    simulateTxAccessor: getSimulateTxAccessorDeployment(filter),
  }
}

export const _tryDeploymentVersions = (
  getDeployment: (filter?: DeploymentFilter) => SingletonDeployment | undefined,
  network: string,
  version: SafeInfo['version'],
): SingletonDeployment | undefined => {
  // Unsupported Safe version
  if (version === null) {
    // Assume latest version as fallback
    return getDeployment({
      version: LATEST_SAFE_VERSION,
      network,
    })
  }

  const [cleanVersion] = version.split('+')

  // Supported Safe version
  return getDeployment({
    version: cleanVersion,
    network,
  })
}

export const _isLegacy = (safeVersion: SafeInfo['version']): boolean => {
  const LEGACY_VERSIONS = '<=1.0.0'
  return !!safeVersion && semverSatisfies(safeVersion, LEGACY_VERSIONS)
}

export const _isL2 = (chain: ChainInfo, safeVersion: SafeInfo['version']): boolean => {
  const L2_VERSIONS = '>=1.3.0'

  // Unsupported safe version
  if (safeVersion === null) {
    return chain.l2
  }

  // We had L1 contracts on xDai, EWC and Volta so we also need to check version is after 1.3.0
  return chain.l2 && semverSatisfies(safeVersion, L2_VERSIONS)
}

export const getSafeContractDeployment = (
  chain: ChainInfo,
  safeVersion: SafeInfo['version'],
): SingletonDeployment | undefined => {
  // Check if prior to 1.0.0 to keep minimum compatibility
  if (_isLegacy(safeVersion)) {
    return getSafeSingletonDeployment({ version: '1.0.0' })
  }

  const getDeployment = _isL2(chain, safeVersion) ? getSafeL2SingletonDeployment : getSafeSingletonDeployment

  return _tryDeploymentVersions(getDeployment, chain.chainId, safeVersion)
}

export const getMultiSendCallOnlyContractDeployment = (chainId: string, safeVersion: SafeInfo['version']) => {
  return _tryDeploymentVersions(getMultiSendCallOnlyDeployment, chainId, safeVersion)
}

export const getFallbackHandlerContractDeployment = (chainId: string, safeVersion: SafeInfo['version']) => {
  return _tryDeploymentVersions(getFallbackHandlerDeployment, chainId, safeVersion)
}

export const getProxyFactoryContractDeployment = (chainId: string, safeVersion: SafeInfo['version']) => {
  return _tryDeploymentVersions(getProxyFactoryDeployment, chainId, safeVersion)
}

export const getSignMessageLibContractDeployment = (chainId: string, safeVersion: SafeInfo['version']) => {
  return _tryDeploymentVersions(getSignMessageLibDeployment, chainId, safeVersion)
}
