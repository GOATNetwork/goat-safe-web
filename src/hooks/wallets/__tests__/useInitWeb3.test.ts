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
