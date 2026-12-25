import { getMultiWeb3ReadOnly } from '@/hooks/wallets/web3'
import { _SAFE_DEPLOYMENTS } from '@safe-global/safe-deployments/dist/deployments'
import ExternalStore from '@/services/ExternalStore'
import { Gnosis_safe__factory } from '@/types/contracts'
import { invariant } from '@/utils/helpers'
import type { Web3Provider } from '@ethersproject/providers'
import Safe, { EthersAdapter } from '@safe-global/protocol-kit'
import type { SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'
import type { GetContractProps, SafeVersion } from '@safe-global/safe-core-sdk-types'
import type { SingletonDeployment } from '@safe-global/safe-deployments'
import type { Provider } from '@ethersproject/providers'
import { ethers } from 'ethers'
import semverSatisfies from 'semver/functions/satisfies'
import { ensureSafeDeployments150Registered, getContractNetworksForOverrides } from './safeCoreSDK.utils'

ensureSafeDeployments150Registered()

export const isLegacyVersion = (safeVersion: string): boolean => {
  const LEGACY_VERSION = '<1.3.0'
  const [cleanVersion] = safeVersion.split('+')
  return semverSatisfies(cleanVersion, LEGACY_VERSION)
}

export type ModernSafeVersion = '1.1.1' | '1.2.0' | '1.3.0' | '1.4.1' | '1.5.0'

export const isValidSafeVersion = (safeVersion?: SafeInfo['version']): safeVersion is ModernSafeVersion => {
  const SAFE_VERSIONS: ModernSafeVersion[] = ['1.5.0', '1.4.1', '1.3.0', '1.2.0', '1.1.1']
  if (!safeVersion) return false
  const [cleanVersion] = safeVersion.split('+')
  return SAFE_VERSIONS.some((version) => semverSatisfies(cleanVersion, version))
}

// `assert` does not work with arrow functions
export function assertValidSafeVersion<T extends SafeInfo['version']>(safeVersion?: T): asserts safeVersion {
  return invariant(isValidSafeVersion(safeVersion), `${safeVersion} is not a valid Safe Account version`)
}

type FlexibleContractProps = Omit<GetContractProps, 'safeVersion'> & {
  safeVersion: SafeVersion | '1.5.0' | string
}

/**
 * EthersAdapter subclass supporting Safe v1.5.0 canonical contract deployments
 * while preserving ethers v5 MulticallProvider compatibility across the app.
 */
export class GoatEthersAdapter extends EthersAdapter {
  private async resolveContractProps(props: FlexibleContractProps): Promise<GetContractProps> {
    const [cleanVersion] = String(props.safeVersion).split('+')
    if (cleanVersion !== '1.5.0') {
      return {
        ...props,
        safeVersion: cleanVersion as SafeVersion,
      }
    }

    const chainId = (await this.getChainId()).toString()
    const deployment = props.singletonDeployment as
      | (SingletonDeployment & { deployments?: { canonical?: { address?: string } } })
      | undefined
    const resolvedAddress =
      props.customContractAddress ??
      deployment?.networkAddresses?.[chainId] ??
      deployment?.deployments?.canonical?.address ??
      deployment?.defaultAddress

    return {
      ...props,
      safeVersion: '1.4.1',
      customContractAddress: resolvedAddress,
    }
  }

  override async getSafeContract(props: FlexibleContractProps) {
    return super.getSafeContract(await this.resolveContractProps(props))
  }

  override async getSafeProxyFactoryContract(props: FlexibleContractProps) {
    return super.getSafeProxyFactoryContract(await this.resolveContractProps(props))
  }

  override async getMultiSendContract(props: FlexibleContractProps) {
    return super.getMultiSendContract(await this.resolveContractProps(props))
  }

  override async getMultiSendCallOnlyContract(props: FlexibleContractProps) {
    return super.getMultiSendCallOnlyContract(await this.resolveContractProps(props))
  }

  override async getCompatibilityFallbackHandlerContract(props: FlexibleContractProps) {
    return super.getCompatibilityFallbackHandlerContract(await this.resolveContractProps(props))
  }

  override async getSignMessageLibContract(props: FlexibleContractProps) {
    return super.getSignMessageLibContract(await this.resolveContractProps(props))
  }

  override async getCreateCallContract(props: FlexibleContractProps) {
    return super.getCreateCallContract(await this.resolveContractProps(props))
  }

  override async getSimulateTxAccessorContract(props: FlexibleContractProps) {
    return super.getSimulateTxAccessorContract(await this.resolveContractProps(props))
  }
}

export const createEthersAdapter = (provider: Web3Provider): EthersAdapter => {
  const signer = provider.getSigner(0)
  return new GoatEthersAdapter({
    ethers,
    signerOrProvider: signer,
  })
}

export const createReadOnlyEthersAdapter = (provider: Provider | undefined = getMultiWeb3ReadOnly()): EthersAdapter => {
  if (!provider) {
    throw new Error('Unable to create `EthersAdapter` without a provider')
  }

  return new GoatEthersAdapter({
    ethers,
    signerOrProvider: provider,
  })
}

type SafeCoreSDKProps = {
  provider: Provider
  chainId: SafeInfo['chainId']
  address: SafeInfo['address']['value']
  implementation: SafeInfo['implementation']['value']
  multisendAddress?: string
  multisendCallOnlyAddress?: string
}

export type { MultiSendContractOverrides } from './safeCoreSDK.utils'
export { getContractNetworksForOverrides } from './safeCoreSDK.utils'

// Safe Core SDK
export const initSafeSDK = async ({
  provider,
  chainId,
  address,
  implementation,
  multisendAddress,
  multisendCallOnlyAddress,
}: SafeCoreSDKProps): Promise<Safe> => {
  const safeVersion = await Gnosis_safe__factory.connect(address, provider).VERSION()

  // find out if the implementation is any of the possible L1Safe singletons
  let isL1SafeMasterCopy = _SAFE_DEPLOYMENTS.some((safeDeployments) =>
    (Object.values(safeDeployments.deployments) ?? []).some(
      (deployment) => deployment.address.toLowerCase() === implementation.toLowerCase(),
    ),
  )

  // Legacy Safe contracts
  if (isLegacyVersion(safeVersion)) {
    isL1SafeMasterCopy = true
  }

  const contractNetworks = getContractNetworksForOverrides(chainId, safeVersion, isL1SafeMasterCopy, {
    multisendAddress,
    multisendCallOnlyAddress,
  })

  return Safe.create({
    ethAdapter: createReadOnlyEthersAdapter(provider),
    safeAddress: address,
    isL1SafeMasterCopy,
    contractNetworks,
  })
}

export const {
  getStore: getSafeSDK,
  setStore: setSafeSDK,
  useStore: useSafeSDK,
} = new ExternalStore<Safe | undefined>()

export const {
  getStore: getSafeImplementation,
  setStore: setSafeImplementation,
  useStore: useSafeImplementation,
} = new ExternalStore<string | undefined>()
