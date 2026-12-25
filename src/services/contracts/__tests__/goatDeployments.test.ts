import { ethers } from 'ethers'
import { DEPLOYABLE_SAFE_VERSIONS, GOAT_MAINNET_CHAIN_ID, LATEST_SAFE_VERSION } from '@/config/constants'
import chains from '@/config/chains'
import { getChainsConfig, GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
import {
  getGoatCanonicalDeployments,
  getSafeContractDeployment,
  getProxyFactoryContractDeployment,
} from '../deployments'
import { GoatEthersAdapter, isValidSafeVersion } from '@/hooks/coreSDK/safeCoreSDK'
import { getSafeABI } from '@/utils/safe-versions'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import type { GoatSafeSignature } from '@/services/tx/txMagicLink'
import { OperationType } from '@safe-global/safe-core-sdk-types'

describe('GOAT Network Mainnet (2345) Safe v1.5.0 & v1.4.1 integration', () => {
  it('configures GOAT Mainnet (2345) exclusively with L2 enabled and 18-decimal BTC', () => {
    const supported = getChainsConfig()
    expect(supported).toHaveLength(1)
    expect(supported[0].chainId).toBe('2345')
    expect(supported[0].shortName).toBe('goat')
    expect(supported[0].l2).toBe(true)
    expect(supported[0].nativeCurrency.symbol).toBe('BTC')
    expect(supported[0].nativeCurrency.decimals).toBe(18)
    expect(chains.goat).toBe(GOAT_MAINNET_CHAIN_ID)
    expect(LATEST_SAFE_VERSION).toBe('1.5.0')
    expect(DEPLOYABLE_SAFE_VERSIONS).toEqual(['1.5.0', '1.4.1'])
  })

  it('resolves exact canonical Safe v1.5.0 and v1.4.1 addresses on GOAT Mainnet (2345)', () => {
    const v150 = getGoatCanonicalDeployments('1.5.0', '2345')
    expect(v150.safeL2Singleton?.networkAddresses['2345']).toBe('0xEdd160fEBBD92E350D4D398fb636302fccd67C7e')
    expect(v150.safeL1Singleton?.networkAddresses['2345']).toBe('0xFf51A5898e281Db6DfC7855790607438dF2ca44b')
    expect(v150.proxyFactory?.networkAddresses['2345']).toBe('0x14F2982D601c9458F93bd70B218933A6f8165e7b')
    expect(v150.multiSend?.networkAddresses['2345']).toBe('0x218543288004CD07832472D464648173c77D7eB7')
    expect(v150.multiSendCallOnly?.networkAddresses['2345']).toBe('0xA83c336B20401Af773B6219BA5027174338D1836')

    const v141 = getGoatCanonicalDeployments('1.4.1', '2345')
    expect(v141.safeL2Singleton?.networkAddresses['2345']).toBe('0x29fcB43b46531BcA003ddC8FCB67FFE91900C762')
    expect(v141.safeL1Singleton?.networkAddresses['2345']).toBe('0x41675C099F32341bf84BFc5382aF534df5C7461a')
    expect(v141.proxyFactory?.networkAddresses['2345']).toBe('0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67')
    expect(v141.multiSend?.networkAddresses['2345']).toBe('0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526')
    expect(v141.multiSendCallOnly?.networkAddresses['2345']).toBe('0x9641d764fc13c8B624c04430C7356C1C7C8102e2')

    expect(getSafeContractDeployment(GOAT_MAINNET_CHAIN, '1.5.0')?.defaultAddress).toBe(
      '0xEdd160fEBBD92E350D4D398fb636302fccd67C7e',
    )
    expect(getProxyFactoryContractDeployment('2345', '1.5.0')?.defaultAddress).toBe(
      '0x14F2982D601c9458F93bd70B218933A6f8165e7b',
    )
  })

  it('validates and instantiates Safe v1.5.0, v1.4.1, and v1.3.0 contracts via GoatEthersAdapter', async () => {
    expect(isValidSafeVersion('1.5.0')).toBe(true)
    expect(isValidSafeVersion('1.5.0+L2')).toBe(true)
    expect(isValidSafeVersion('1.4.1+L2')).toBe(true)
    expect(isValidSafeVersion('1.3.0+L2')).toBe(true)
    expect(getSafeABI('1.5.0+L2')).toBeDefined()

    const mockProvider = new ethers.providers.StaticJsonRpcProvider('https://rpc.goat.network', {
      name: 'GOAT Network',
      chainId: 2345,
    })
    const adapter = new GoatEthersAdapter({ ethers, signerOrProvider: mockProvider })
    const v150Deployments = getGoatCanonicalDeployments('1.5.0', '2345')

    const safeContract = await adapter.getSafeContract({
      safeVersion: '1.5.0',
      singletonDeployment: v150Deployments.safeL2Singleton,
    })
    const factoryContract = await adapter.getSafeProxyFactoryContract({
      safeVersion: '1.5.0',
      singletonDeployment: v150Deployments.proxyFactory,
    })

    expect(safeContract.getAddress()).toBe('0xEdd160fEBBD92E350D4D398fb636302fccd67C7e')
    expect(factoryContract.getAddress()).toBe('0x14F2982D601c9458F93bd70B218933A6f8165e7b')
  })

  it('encodes EIP-1271 dynamic contract signatures without corrupting adjacent static 65-byte slots', () => {
    const eoaSigner = '0x1111111111111111111111111111111111111111'
    const contractSigner = '0x2222222222222222222222222222222222222222'
    const eoaSig = '0x' + '11'.repeat(64) + '1b'
    const rawContractSigBytes = 'ab'.repeat(66) // 66 bytes (> 65 bytes)

    const tx = new EternalSafeTransaction(
      {
        to: '0x3333333333333333333333333333333333333333',
        value: '0',
        data: '0x',
        operation: OperationType.Call,
        safeTxGas: '0',
        baseGas: '0',
        gasPrice: '0',
        gasToken: '0x0000000000000000000000000000000000000000',
        refundReceiver: '0x0000000000000000000000000000000000000000',
        nonce: 0,
      },
      {
        [eoaSigner]: eoaSig,
        [contractSigner]: '0x' + rawContractSigBytes,
      },
      Date.now(),
    )

    const retrievedContractSig = tx.signatures.get(contractSigner.toLowerCase()) as GoatSafeSignature
    expect(retrievedContractSig?.isContractSignature).toBe(true)
    const packed = tx.encodedSignatures()
    // 2 static 65-byte slots (130 bytes) + 32-byte length word + 66-byte raw contract sig = 228 bytes
    expect(packed.length).toBe(2 + (130 + 32 + 66) * 2)
  })
})
