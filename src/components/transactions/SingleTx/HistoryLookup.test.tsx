import { utils } from 'ethers'
import { act, fireEvent, render, screen } from '@/tests/test-utils'
import { createMockSafeTransaction } from '@/tests/transactions'
import { POLLING_INTERVAL } from '@/config/constants'
import * as info from '@/hooks/loadables/useLoadSafeInfo'
import useLoadableStores from '@/hooks/useLoadableStores'
import * as web3 from '@/hooks/wallets/web3'
import { CodedException } from '@/services/exceptions'
import { defaultSafeInfo } from '@/store/safeInfoSlice'
import { buildMultisigTxId } from '@/utils/tx-id'
import { getSafeABI } from '@/utils/safe-versions'
import SingleTx from './index'

// Run history through the same polling and Redux updates as the app.
jest.mock('@/hooks/loadables/useLoadChains', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadBalances', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadCollectiblesBalance', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadSpendingLimits', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadTxQueue', () => () => [undefined, undefined, false])

const address = '0x' + '44'.repeat(20)
const safe = { ...defaultSafeInfo, address: { value: address }, chainId: '2345', version: '1.5.0', nonce: 1 }
const safeInfo = { data: safe, loading: false }
const hash = utils.id('proposal')
const id = buildMultisigTxId(address, hash)
const importButton = { name: 'Import signed files' }

function signedFile() {
  const signer = '0x' + '11'.repeat(20)
  const { data } = createMockSafeTransaction({ to: signer, data: '0x' })
  const text = JSON.stringify({
    format: 'goat-safe-signed-tx',
    version: '1',
    chainId: safe.chainId,
    safeAddress: address,
    safeVersion: safe.version,
    safeTxHash: hash,
    safeTx: { ...data, value: '1', nonce: '1', operation: '0' },
    signatures: [{ signer, data: '0x' + '11'.repeat(64) + '1b', signatureType: 'eip712' }],
  })
  return { name: 'example.signed.json', size: text.length, text: async () => text }
}

function PollingPage() {
  useLoadableStores()
  return <SingleTx />
}

afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it.each([false, true])('waits for the first history result before suggesting import (loading=%s)', async (loading) => {
  await act(async () => {
    render(<SingleTx />, {
      routerProps: { query: { id } },
      initialReduxState: { safeInfo, txHistory: { data: undefined, loading } },
    })
  })
  expect(screen.queryByText(/not saved on this device/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', importButton)).not.toBeInTheDocument()
})

it('preserves selected files and pasted JSON across history retries until the execution is found', async () => {
  jest.useFakeTimers()
  jest.spyOn(CodedException.prototype, 'log').mockImplementation(() => {})
  const abi = new utils.Interface(getSafeABI(safe.version)!)
  const execution = {
    ...abi.encodeEventLog(abi.getEvent('ExecutionSuccess'), [hash, 0]),
    address,
    blockNumber: 1,
    transactionHash: utils.id('outer'),
  }
  let rejectRetry!: (error: Error) => void
  const getLogs = jest
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectRetry = reject
        }),
    )
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([execution])
  const provider = { _isProvider: true, getLogs, getBlock: async () => null, getTransaction: async () => null }
  jest.spyOn(info, 'default').mockReturnValue([safe, undefined, false])
  jest
    .spyOn(web3, 'useMultiWeb3ReadOnly')
    .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
  await act(async () => {
    render(<PollingPage />, { routerProps: { query: { id } } })
  })
  expect(screen.getByText(/Unable to check the transaction history/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', importButton))
  const dialog = screen.getByRole('dialog')
  await act(async () => {
    fireEvent.change(dialog.querySelector('input[type=file]')!, { target: { files: [signedFile()] } })
  })
  fireEvent.change(screen.getByLabelText('Paste signed JSON'), { target: { value: '{"draft":' } })
  const expectDraft = () => {
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(screen.getByText('example.signed.json · Unverified')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review & import signatures' })).toBeDisabled()
    expect(screen.getByLabelText('Paste signed JSON')).toHaveValue('{"draft":')
  }
  const poll = () =>
    act(async () => {
      jest.advanceTimersByTime(POLLING_INTERVAL)
    })
  expectDraft()
  await poll()
  expect(getLogs).toHaveBeenCalledTimes(2)
  expectDraft()
  await act(async () => rejectRetry(new Error('Still unavailable')))
  expectDraft()
  await poll()
  expect(screen.queryByText(/Unable to check the transaction history/)).not.toBeInTheDocument()
  expectDraft()
  await poll()
  expect(screen.getByText('Success')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', importButton)).not.toBeInTheDocument()
})

it('discards an open draft when navigating to a different proposal in the same Safe', async () => {
  const query = { id }
  const { rerender } = render(<SingleTx />, {
    routerProps: { query },
    initialReduxState: { safeInfo, txHistory: { data: {}, loading: false } },
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', importButton))
  })
  fireEvent.change(screen.getByLabelText('Paste signed JSON'), { target: { value: 'draft' } })
  query.id = buildMultisigTxId(address, utils.id('another proposal'))
  rerender(<SingleTx />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', importButton))
  })
  expect(screen.getByLabelText('Paste signed JSON')).toHaveValue('')
})
