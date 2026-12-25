import EthSafeTransaction from '@safe-global/protocol-kit/dist/src/utils/transactions/SafeTransaction'
import { OperationType, type SafeTransaction } from '@safe-global/safe-core-sdk-types'
import {
  encodeTransactionMagicLink,
  decodeTransactionMagicLink,
  GoatSafeSignature,
  stringifyWithBigInt,
} from '../txMagicLink'

describe('txMagicLink', () => {
  it('should encode and decode correctly', () => {
    const tx = {
      txParams: {
        data: '0x',
        baseGas: 21000,
        gasPrice: 10000000000,
        safeTxGas: 11000,
        gasToken: '0x0000000000000000000000000000000000000000',
        nonce: 0,
        refundReceiver: '0x1234567890123456789012345678901234567890',
        value: '1000000000000000000',
        to: '0x1234567890123456789012345678901234567890',
        operation: OperationType.Call,
      },
      signatures: {
        '0x1234567890123456789012345678901234567890': '0x123',
      },
    } as unknown as SafeTransaction

    const link = encodeTransactionMagicLink(tx)

    const decoded = decodeTransactionMagicLink(link)

    expect(decoded).toEqual(tx)
  })

  it('serializes bigint fields without throwing and preserves EIP-1271 contract signatures', () => {
    expect(() => stringifyWithBigInt({ chainId: BigInt(2345) })).not.toThrow()
    expect(stringifyWithBigInt({ chainId: BigInt(2345) })).toBe('{"chainId":"2345"}')

    const safeTx = new EthSafeTransaction({
      to: '0x1234567890123456789012345678901234567890',
      value: '1000000000000000000',
      data: '0x',
      operation: OperationType.Call,
      safeTxGas: '0',
      baseGas: '0',
      gasPrice: '0',
      gasToken: '0x0000000000000000000000000000000000000000',
      refundReceiver: '0x0000000000000000000000000000000000000000',
      nonce: 1,
    })

    const eoaSigner = '0x1111111111111111111111111111111111111111'
    const contractSigner = '0x2222222222222222222222222222222222222222'
    const eoaSig = '0x' + 'aa'.repeat(64) + '1b'
    const dynamicContractSig = '0x' + '00'.repeat(31) + '41' + 'bb'.repeat(65)

    safeTx.addSignature(new GoatSafeSignature(eoaSigner, eoaSig, false))
    safeTx.addSignature(new GoatSafeSignature(contractSigner, dynamicContractSig, true))

    const link = encodeTransactionMagicLink(safeTx)
    const decoded = decodeTransactionMagicLink(link)

    expect(decoded).toBeDefined()
    const hydratedContractSig = decoded?.signatures.get(contractSigner.toLowerCase()) as GoatSafeSignature
    expect(hydratedContractSig).toBeInstanceOf(GoatSafeSignature)
    expect(hydratedContractSig.isContractSignature).toBe(true)
  })
})
