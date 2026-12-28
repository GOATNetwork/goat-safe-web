import type Safe from '@safe-global/protocol-kit'
import { utils } from 'ethers'
import { Profiler } from 'react'
import { act, cleanup, render, screen } from '@/tests/test-utils'
import { POLLING_INTERVAL } from '@/config/constants'
import * as core from '@/hooks/coreSDK/safeCoreSDK'
import { useInitSafeCoreSDK } from '@/hooks/coreSDK/useInitSafeCoreSDK'
import useLoadableStores from '@/hooks/useLoadableStores'
import useSafeInfo from '@/hooks/useSafeInfo'
import * as web3 from '@/hooks/wallets/web3'
import * as exceptions from '@/services/exceptions'
import { getSafeABI } from '@/utils/safe-versions'
import { buildMultisigTxId } from '@/utils/tx-id'
import SingleTx from './index'

// Keep the SDK lifecycle, Safe info, history polling and Redux updates connected.
jest.mock('@/hooks/loadables/useLoadChains', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadBalances', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadCollectiblesBalance', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadSpendingLimits', () => () => [undefined, undefined, false])
jest.mock('@/hooks/loadables/useLoadTxQueue', () => () => [undefined, undefined, false])

const [first, slow, last] = ['1', '2', '3'].map((digit) => '0x' + digit.repeat(40))
const implementation = '0x' + '55'.repeat(20)
const abi = new utils.Interface(getSafeABI('1.5.0')!)
const hash = (address: string) => utils.id('proposal for ' + address)
const mismatch = /does not match the selected Safe/

const sdkFor = (address: string) =>
  ({
    getAddress: async () => address,
    getChainId: async () => 2345,
    getThreshold: async () => 1,
    getNonce: async () => 1,
    getOwners: async () => [first],
    getModules: async () => [],
    getGuard: async () => null,
    getFallbackHandler: async () => null,
    getContractVersion: async () => '1.5.0',
    getContractManager: () => ({ isL1SafeMasterCopy: false }),
  } as unknown as Safe)

function Page() {
  useLoadableStores()
  useInitSafeCoreSDK()
  const { safeAddress } = useSafeInfo()
  return (
    <>
      <span data-testid="active-safe">{safeAddress}</span>
      <SingleTx />
    </>
  )
}

const originalUrl = window.location.href
afterEach(() => {
  cleanup()
  core.setSafeSDK(undefined)
  core.setSafeImplementation(undefined)
  jest.restoreAllMocks()
  jest.useRealTimers()
  window.history.replaceState({}, '', originalUrl)
})

async function start() {
  jest.useFakeTimers()
  const provider = {
    _isProvider: true,
    getNetwork: async () => ({ chainId: 2345 }),
    getCode: async () => '0x01',
    getStorageAt: async (address: string) => utils.hexZeroPad(address === slow ? slow : implementation, 32),
    getLogs: async ({ address }: { address: string }) => [
      {
        ...abi.encodeEventLog(abi.getEvent('ExecutionSuccess'), [hash(address), 0]),
        address,
        blockNumber: 1,
        transactionHash: utils.id('outer ' + address),
      },
    ],
    getBlock: async () => null,
    getTransaction: async () => null,
  }
  jest
    .spyOn(web3, 'useMultiWeb3ReadOnly')
    .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
  let resolve!: (sdk: Safe) => void
  let reject!: (error: Error) => void
  const pending = new Promise<Safe>((success, failure) => {
    resolve = success
    reject = failure
  })
  const init = jest
    .spyOn(core, 'initSafeSDK')
    .mockImplementation(async ({ address }) => (address === slow ? pending : sdkFor(address)))
  const query = { safe: '', id: '' }
  const route = (address: string, idAddress = address, prefix = 'goat') => {
    query.safe = prefix + ':' + address
    query.id = buildMultisigTxId(idAddress, hash(idAddress))
    window.history.replaceState({}, '', '/transactions/tx?' + new URLSearchParams(query))
  }
  const frames: string[] = []
  const page = () => (
    <Profiler id="page" onRender={() => frames.push(document.body.textContent ?? '')}>
      <Page />
    </Profiler>
  )
  route(first)
  const { rerender } = render(page(), { routerProps: { query } })
  expect(await screen.findByText('Success')).toBeInTheDocument()
  const go = async (address: string, idAddress = address, prefix = 'goat') => {
    frames.length = 0
    route(address, idAddress, prefix)
    await act(async () => rerender(page()))
  }
  await go(slow)
  expect(init).toHaveBeenCalledWith(expect.objectContaining({ address: slow }))
  return { go, frames, resolve, reject }
}

it('waits for the routed Safe before validating the ID and still rejects an unrelated ID', async () => {
  const { frames, go, resolve } = await start()
  expect(frames.join(' ')).not.toMatch(mismatch)
  expect(screen.getByTestId('active-safe')).toBeEmptyDOMElement()
  expect(core.getSafeSDK()).toBeUndefined()
  expect(core.getSafeImplementation()).toBeUndefined()
  await act(async () => resolve(sdkFor(slow)))
  expect(screen.getByTestId('active-safe')).toHaveTextContent(slow)
  expect(screen.getByText('Success')).toBeInTheDocument()
  expect(frames.join(' ')).not.toMatch(/does not match the selected Safe|not saved on this device/)
  await go(slow, first)
  expect(screen.getByText(mismatch)).toBeInTheDocument()
})

it('hides the previous execution when the same address is selected on another chain', async () => {
  const { frames, go, resolve } = await start()
  await act(async () => resolve(sdkFor(slow)))
  expect(screen.getByText('Success')).toBeInTheDocument()
  await go(slow, slow, 'eth')
  expect(frames.join(' ')).not.toMatch(/Success|does not match the selected Safe|not saved on this device/)
  expect(core.getSafeSDK()).toBeUndefined()
  expect(screen.getByTestId('active-safe')).toBeEmptyDOMElement()
})

it('reports initialization failure for the current Safe', async () => {
  const report = jest
    .spyOn(exceptions, 'trackError')
    .mockImplementation((code, message) => new exceptions.CodedException(code, message))
  const { reject } = await start()
  await act(async () => reject(new Error('Current RPC failure')))
  expect(report).toHaveBeenCalledWith(exceptions.Errors._105, 'Current RPC failure')
  expect(core.getSafeSDK()).toBeUndefined()
  expect(core.getSafeImplementation()).toBeUndefined()
})

it.each(['success', 'failure'])('ignores late SDK %s after a second Safe switch', async (outcome) => {
  const report = jest.spyOn(exceptions, 'trackError')
  const { go, resolve, reject } = await start()
  await go(last)
  const current = core.getSafeSDK()
  expect(await current?.getAddress()).toBe(last)
  await act(async () => {
    if (outcome === 'success') resolve(sdkFor(slow))
    else reject(new Error('Late RPC failure'))
  })
  const expectLastSafe = () => {
    expect(core.getSafeSDK()).toBe(current)
    expect(core.getSafeImplementation()).toBe(implementation)
    expect(screen.getByTestId('active-safe')).toHaveTextContent(last)
    expect(screen.getByText('Success')).toBeInTheDocument()
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument()
  }
  expectLastSafe()
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      jest.advanceTimersByTime(POLLING_INTERVAL)
    })
    expectLastSafe()
  }
  expect(report).not.toHaveBeenCalled()
})
