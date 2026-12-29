import * as executionSender from '../sendExecution'
import { setSafeSDK } from '@/hooks/coreSDK/safeCoreSDK'
import type Safe from '@safe-global/protocol-kit'
import type { SafeTransactionDataPartial } from '@safe-global/safe-core-sdk-types'
import * as txEvents from '../../txEvents'
import {
  createTx as createTxLibrary,
  createExistingTx,
  createRejectTx,
  dispatchTxExecution,
  dispatchTxSigning,
} from '..'
import { ErrorCode } from '@ethersproject/logger'
import { waitFor } from '@/tests/test-utils'

import type { EIP1193Provider, OnboardAPI, WalletState, AppState } from '@web3-onboard/core'
import { hexZeroPad } from 'ethers/lib/utils'
import type { EternalSafeTransaction } from '@/store/addedTxsSlice'

// Mock getTransactionDetails
jest.mock('@safe-global/safe-gateway-typescript-sdk', () => ({
  postSafeGasEstimation: jest.fn(() => Promise.resolve({ safeTxGas: 60000, recommendedNonce: 17 })),
  Operation: {
    CALL: 0,
  },
  DetailedExecutionInfoType: {
    MULTISIG: 0,
    MODULE: 1,
  },
  TransactionStatus: {
    AWAITING_CONFIRMATIONS: 0,
    AWAITING_EXECUTION: 1,
    EXECUTED: 2,
    FAILED: 3,
    REVERTED: 4,
    CANCELLED: 5,
    SUCCESS: 6,
  },
  TransactionInfoType: {
    CUSTOM: 0,
  },
}))

const mockProvider = {
  request: jest.fn,
} as unknown as EIP1193Provider

const mockOnboardState = {
  chains: [],
  walletModules: [],
  wallets: [
    {
      label: 'Wallet 1',
      icon: '',
      provider: mockProvider,
      chains: [{ id: '0x5' }],
      accounts: [
        {
          address: '0x1234567890123456789012345678901234567890',
          ens: null,
          uns: null,
          balance: null,
        },
      ],
    },
  ] as unknown as WalletState[],
  accountCenter: {
    enabled: true,
  },
} as unknown as AppState

const mockOnboard = {
  connectWallet: jest.fn(),
  disconnectWallet: jest.fn(),
  setChain: jest.fn(),
  state: {
    select: (key: keyof AppState) => ({
      subscribe: (next: any) => {
        next(mockOnboardState[key])

        return {
          unsubscribe: jest.fn(),
        }
      },
    }),
    get: () => mockOnboardState,
  },
} as unknown as OnboardAPI

// Mock Safe SDK
const mockSafeSDK = {
  createTransaction: jest.fn(() => ({
    signatures: new Map(),
    addSignature: jest.fn(),
    data: {
      nonce: '1',
    },
  })),
  createRejectionTransaction: jest.fn(() => ({
    addSignature: jest.fn(),
  })),
  signTransaction: jest.fn(() => Promise.resolve({})),

  connect: jest.fn(() => Promise.resolve(mockSafeSDK)),
  getChainId: jest.fn(() => Promise.resolve(4)),
  getAddress: jest.fn(() => '0x0000000000000000000000000000000000000123'),
  getTransactionHash: jest.fn(() => Promise.resolve('0x1234567890')),
  getContractVersion: jest.fn(() => Promise.resolve('1.1.1')),
} as unknown as Safe

async function createTx(txParams: SafeTransactionDataPartial, nonce?: number) {
  const tx = (await createTxLibrary(txParams, nonce)) as EternalSafeTransaction
  tx.timestamp = 1234567890
  return tx
}

describe('txSender', () => {
  beforeAll(() => {
    setSafeSDK(mockSafeSDK)

    jest.spyOn(txEvents, 'txDispatch')
    jest.spyOn(executionSender, 'sendExecution').mockResolvedValue({
      hash: '0x01',
      response: { wait: jest.fn(() => Promise.resolve({ status: 1, logs: [] })) },
    } as unknown as Awaited<ReturnType<typeof executionSender.sendExecution>>)
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('createTx', () => {
    it('should create a tx', async () => {
      const txParams = {
        to: '0x123',
        value: '1',
        data: '0x0',
        safeTxGas: '60000',
      }
      await createTx(txParams)

      const safeTransactionData = {
        to: '0x123',
        value: '1',
        data: '0x0',
        safeTxGas: '60000',
      }
      expect(mockSafeSDK.createTransaction).toHaveBeenCalledWith({ safeTransactionData })
    })

    it('should create a tx with a given nonce', async () => {
      const txParams = {
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 100,
      }
      await createTx(txParams, 18)

      const safeTransactionData = {
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 18,
      }
      expect(mockSafeSDK.createTransaction).toHaveBeenCalledWith({ safeTransactionData })
    })
  })

  describe('createExistingTx', () => {
    it('restores the exact stored data and short contract signature without SDK reconstruction', () => {
      const signer = hexZeroPad('0x42', 20)
      const data = {
        to: signer,
        data: '0x',
        value: '0',
        operation: 0,
        nonce: 0,
        safeTxGas: '0',
        baseGas: '0',
        gasPrice: '0',
        gasToken: signer,
        refundReceiver: signer,
      }
      const tx = createExistingTx({
        data,
        signatures: { [signer]: '0x1201' },
        signatureTypes: { [signer]: 'eip1271' },
        timestamp: 1,
      })
      expect(tx.data).toEqual(data)
      expect(tx.data).not.toBe(data)
      expect(tx.signatures.get(signer)?.dynamicPart()).toContain('1201')
      expect(tx.legacySigners.size).toBe(0)
      expect(mockSafeSDK.createTransaction).not.toHaveBeenCalled()
    })
  })

  describe('createRejectTx', () => {
    it('should create a tx to reject a proposal', async () => {
      const tx = await createRejectTx(1)

      expect(mockSafeSDK.createRejectionTransaction).toHaveBeenCalledWith(1)
      expect(tx).toBeDefined()
      expect(tx.addSignature).toBeDefined()
    })
  })

  describe('dispatchTxSigning', () => {
    it('should sign a tx', async () => {
      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      const signedTx = await dispatchTxSigning(tx, '1.3.0', mockOnboard, '5', '0x345')

      expect(mockSafeSDK.createTransaction).toHaveBeenCalled()

      expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
      expect(mockSafeSDK.signTransaction).not.toHaveBeenCalledWith(expect.anything(), 'eth_sign')

      expect(signedTx).not.toBe(tx)

      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGN_FAILED', { txId: '0x345', error: new Error('error') })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
    })

    it('should only sign with `eth_signTypedData` on older Safes', async () => {
      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      const signedTx = await dispatchTxSigning(tx, '1.0.0', mockOnboard, '5', '0x345')

      expect(mockSafeSDK.createTransaction).toHaveBeenCalledTimes(1)

      expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
      expect(mockSafeSDK.signTransaction).not.toHaveBeenCalledWith(expect.anything(), 'eth_sign')

      expect(signedTx).not.toBe(tx)

      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGN_FAILED', { txId: '0x345', error: new Error('error') })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
    })

    it("should only sign with `eth_signTypedData` for unsupported contracts (backend returns `SafeInfo['version']` as `null`)", async () => {
      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      const signedTx = await dispatchTxSigning(tx, null, mockOnboard, '5', '0x345')

      expect(mockSafeSDK.createTransaction).toHaveBeenCalledTimes(1)

      expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
      expect(mockSafeSDK.signTransaction).not.toHaveBeenCalledWith(expect.anything(), 'eth_sign')

      expect(signedTx).not.toBe(tx)

      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGN_FAILED', { txId: '0x345', error: new Error('error') })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
    })

    it('should iterate over each signing method on newer Safes', async () => {
      ;(mockSafeSDK.signTransaction as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('error'))) // `eth_signTypedData` fails

      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      const signedTx = await dispatchTxSigning(tx, '1.3.0', mockOnboard, '5', '0x345')

      expect(mockSafeSDK.createTransaction).toHaveBeenCalledTimes(1)

      expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
      expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_sign')

      expect(signedTx).not.toBe(tx)

      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGN_FAILED', { txId: '0x345', error: new Error('error') })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
    })

    it('should not iterate over the sequential signing method if the previous threw a rejection error', async () => {
      ;(mockSafeSDK.signTransaction as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('rejected'))) // `eth_signTypedData` fails

      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      let signedTx

      try {
        signedTx = await dispatchTxSigning(tx, '1.3.0', mockOnboard, '5', '0x345')
      } catch (error) {
        expect(mockSafeSDK.createTransaction).toHaveBeenCalledTimes(1)

        expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
        expect(mockSafeSDK.signTransaction).not.toHaveBeenCalledWith(expect.anything(), 'eth_sign')

        expect(signedTx).not.toBe(tx)

        expect((error as Error).message).toBe('rejected')

        expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGN_FAILED', {
          txId: '0x345',
          error,
        })
        expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
      }
    })

    it('should throw the non-rejection error if it is the final signing method', async () => {
      ;(mockSafeSDK.signTransaction as jest.Mock)
        .mockImplementationOnce(() => Promise.reject(new Error('error'))) // `eth_signTypedData` fails
        .mockImplementationOnce(() => Promise.reject(new Error('failure-specific error'))) // `eth_sign` fails

      const tx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      let signedTx

      try {
        signedTx = await dispatchTxSigning(tx, '1.3.0', mockOnboard, '5', '0x345')
      } catch (error) {
        expect(mockSafeSDK.createTransaction).toHaveBeenCalledTimes(1)

        expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_signTypedData')
        expect(mockSafeSDK.signTransaction).toHaveBeenCalledWith(expect.anything(), 'eth_sign')

        expect(signedTx).not.toBe(tx)

        expect((error as Error).message).toBe('failure-specific error')

        expect(txEvents.txDispatch).toHaveBeenCalledWith('SIGN_FAILED', {
          txId: '0x345',
          error,
        })
        expect(txEvents.txDispatch).not.toHaveBeenCalledWith('SIGNED', { txId: '0x345' })
      }
    })
  })

  describe('dispatchTxExecution', () => {
    beforeEach(() => {
      window.localStorage.removeItem('GOATSAFE__execution__5__tx_id_123')
    })
    it('does not report success for a receipt with no matching events', async () => {
      const txId = 'tx_id_123'
      const safeAddress = hexZeroPad('0x123', 20)

      const safeTx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      await dispatchTxExecution(safeTx, {}, txId, mockOnboard, '5', safeAddress)

      expect(executionSender.sendExecution).toHaveBeenCalled()
      expect(txEvents.txDispatch).toHaveBeenCalledWith('EXECUTING', { txId, safeAddress, chainId: '5' })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('PROCESSING', expect.objectContaining({ txId }))
      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('PROCESSED', expect.objectContaining({ txId, safeAddress }))
    })

    it('should fail executing a tx', async () => {
      jest.spyOn(executionSender, 'sendExecution').mockImplementationOnce(() => Promise.reject(new Error('error')))

      const txId = 'tx_id_123'
      const safeAddress = hexZeroPad('0x123', 20)

      const safeTx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      await expect(dispatchTxExecution(safeTx, {}, txId, mockOnboard, '5', safeAddress)).rejects.toThrow('error')

      expect(executionSender.sendExecution).toHaveBeenCalled()
      expect(txEvents.txDispatch).toHaveBeenCalledWith('FAILED', {
        txId,
        safeAddress,
        chainId: '5',
        error: new Error('error'),
      })
    })

    it('should revert a tx', async () => {
      jest.spyOn(executionSender, 'sendExecution').mockImplementationOnce(() =>
        Promise.resolve({
          hash: '0x02',
          response: {
            wait: jest.fn(() => Promise.resolve({ status: 0 })),
          },
        } as unknown as Awaited<ReturnType<typeof executionSender.sendExecution>>),
      )

      const txId = 'tx_id_123'

      const safeTx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      await dispatchTxExecution(safeTx, {}, txId, mockOnboard, '5', '0x123')

      expect(executionSender.sendExecution).toHaveBeenCalled()
      expect(txEvents.txDispatch).toHaveBeenCalledWith('EXECUTING', { txId, safeAddress: '0x123', chainId: '5' })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('PROCESSING', expect.objectContaining({ txId }))
      expect(txEvents.txDispatch).toHaveBeenCalledWith('REVERTED', {
        txId,
        safeAddress: '0x123',
        chainId: '5',
        error: new Error('Transaction reverted by EVM'),
      })
    })

    it('should cancel a tx', async () => {
      jest.spyOn(executionSender, 'sendExecution').mockImplementationOnce(() =>
        Promise.resolve({
          hash: '0x03',
          response: {
            wait: jest.fn(() =>
              Promise.reject({ code: ErrorCode.TRANSACTION_REPLACED, reason: 'cancelled', receipt: { status: 1 } }),
            ),
          },
        } as unknown as Awaited<ReturnType<typeof executionSender.sendExecution>>),
      )

      const txId = 'tx_id_123'

      const safeTx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      await dispatchTxExecution(safeTx, {}, txId, mockOnboard, '5', '0x123')

      expect(executionSender.sendExecution).toHaveBeenCalled()
      expect(txEvents.txDispatch).toHaveBeenCalledWith('EXECUTING', { txId, safeAddress: '0x123', chainId: '5' })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('PROCESSING', expect.objectContaining({ txId }))

      await waitFor(() =>
        expect(txEvents.txDispatch).toHaveBeenCalledWith('FAILED', {
          txId: 'tx_id_123',
          safeAddress: '0x123',
          chainId: '5',
          error: new Error('Transaction cancelled'),
        }),
      )
    })

    it('should reprice a tx', async () => {
      jest.spyOn(executionSender, 'sendExecution').mockImplementationOnce(() =>
        Promise.resolve({
          hash: '0x04',
          response: {
            wait: jest.fn(() => Promise.reject({ code: ErrorCode.TRANSACTION_REPLACED, reason: 'repriced' })),
          },
        } as unknown as Awaited<ReturnType<typeof executionSender.sendExecution>>),
      )

      const txId = 'tx_id_123'

      const safeTx = await createTx({
        to: '0x123',
        value: '1',
        data: '0x0',
        nonce: 1,
      })

      await dispatchTxExecution(safeTx, {}, txId, mockOnboard, '5', '0x123')

      expect(executionSender.sendExecution).toHaveBeenCalled()
      expect(txEvents.txDispatch).toHaveBeenCalledWith('EXECUTING', { txId, safeAddress: '0x123', chainId: '5' })
      expect(txEvents.txDispatch).toHaveBeenCalledWith('PROCESSING', expect.objectContaining({ txId }))
      expect(txEvents.txDispatch).not.toHaveBeenCalledWith('FAILED')
    })
  })
})
