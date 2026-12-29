import { act, renderHook } from '@/tests/test-utils'
import * as chains from '@/hooks/useChains'
import { useAppSelector } from '@/store'
import type { ChainInfo } from '@/store/customChainsSlice'
import { selectNotifications } from '@/store/notificationsSlice'
import * as web3 from '../web3'
import { useInitWeb3 } from '../useInitWeb3'

const chain = (chainId: string) =>
  ({ chainId, rpcUri: { authentication: 'NO_AUTHENTICATION', value: 'https://' + chainId + '.invalid' } } as ChainInfo)

afterEach(() => {
  jest.restoreAllMocks()
  web3.setWeb3ReadOnly(undefined)
  web3.setMultiWeb3ReadOnly(undefined)
})

it.each(['success', 'failure'])('ignores late RPC network detection %s after a chain switch', async (outcome) => {
  const selected = jest.spyOn(chains, 'useCurrentChain').mockReturnValue(chain('1'))
  let complete!: () => void
  const pending = new Promise((resolve, reject) => {
    complete = () => (outcome === 'success' ? resolve({ chainId: 1 }) : reject(new Error('Previous RPC failed')))
  })
  const makeProvider = (network: Promise<unknown>) =>
    ({ _networkPromise: network, getCode: async () => '0x01' } as unknown as ReturnType<typeof web3.createWeb3ReadOnly>)
  const current = makeProvider(Promise.resolve({ chainId: 2345 }))
  jest.spyOn(web3, 'createWeb3ReadOnly').mockReturnValueOnce(makeProvider(pending)).mockReturnValue(current)
  const multi = jest
    .spyOn(web3, 'createMultiWeb3ReadOnly')
    .mockReturnValue({} as ReturnType<typeof web3.createMultiWeb3ReadOnly>)
  const { result, rerender } = renderHook(() => {
    useInitWeb3()
    return useAppSelector(selectNotifications)
  })
  selected.mockReturnValue(chain('2345'))
  await act(async () => rerender())
  expect(web3.getWeb3ReadOnly()).toBe(current)
  await act(async () => complete())
  expect(web3.getWeb3ReadOnly()).toBe(current)
  expect(multi).toHaveBeenCalledTimes(1)
  expect(result.current).toHaveLength(0)
})

it.each(['0x', '0x1234', 'error'])(
  'reads balances directly until the Multicall3 code check resolves (%s)',
  async (code) => {
    jest.spyOn(chains, 'useCurrentChain').mockReturnValue(chain('2345'))
    let finish!: () => void
    const pending = new Promise<string>((resolve, reject) => {
      finish = () => (code === 'error' ? reject(new Error('RPC unavailable')) : resolve(code))
    })
    jest.spyOn(web3, 'createWeb3ReadOnly').mockReturnValue({
      _networkPromise: Promise.resolve({ chainId: 2345 }),
      getCode: () => pending,
    } as unknown as ReturnType<typeof web3.createWeb3ReadOnly>)
    const multi = { isMulticallEnabled: true } as ReturnType<typeof web3.createMultiWeb3ReadOnly>
    jest.spyOn(web3, 'createMultiWeb3ReadOnly').mockReturnValue(multi)
    await act(async () => {
      renderHook(() => useInitWeb3())
    })
    expect(web3.getMultiWeb3ReadOnly()).toBe(multi)
    expect(multi.isMulticallEnabled).toBe(false)
    await act(async () => finish())
    expect(multi.isMulticallEnabled).toBe(code === '0x1234')
  },
)
