import { tokenProvider } from '@/tests/tokenProvider'
import { BigNumber, constants, utils } from 'ethers'
import { renderHook, waitFor } from '@/tests/test-utils'
import { GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
import { GOAT_MAINNET_TOKENS } from '@/config/goatTokens'
import { useCurrentChain } from '@/hooks/useChains'
import { useTokens } from '@/hooks/useTokens'
import { useTokenList } from '@/hooks/useTokenList'
import useLoadBalances from '@/hooks/loadables/useLoadBalances'
import { getERC20Balance } from '@/utils/tokens'
import { useMultiWeb3ReadOnly } from '@/hooks/wallets/web3'

jest.mock('@/hooks/useChains', () => ({ useCurrentChain: jest.fn() }))
jest.mock('@/hooks/useSafeInfo', () => () => ({ safeAddress: '0x' + '42'.repeat(20) }))
jest.mock('@/hooks/useTokenList', () => ({ useTokenList: jest.fn() }))
jest.mock('@/utils/tokens', () => ({ getERC20Balance: jest.fn() }))
jest.mock('@/hooks/wallets/web3', () => ({
  ...jest.requireActual('@/hooks/wallets/web3'),
  useMultiWeb3ReadOnly: jest.fn(),
}))

const usdc = GOAT_MAINNET_TOKENS.find((t) => t.symbol === 'USDC.g')!
const extra = { ...usdc, address: '0x' + '22'.repeat(20), symbol: 'EXTRA', extensions: { custom: true } }
const provider = {} as ReturnType<typeof useMultiWeb3ReadOnly>
beforeEach(() => {
  jest.mocked(useCurrentChain).mockReturnValue(GOAT_MAINNET_CHAIN)
  jest.mocked(useMultiWeb3ReadOnly).mockReturnValue(provider)
})

it('discovers GOAT balances locally alongside BTC, skips empty curated balances and isolates reverts', async () => {
  jest.mocked(getERC20Balance).mockImplementation(async (_, address) => {
    if (address === GOAT_MAINNET_TOKENS[1].address) throw Error('revert')
    return BigNumber.from(address === usdc.address ? '1234567' : 0)
  })
  const { result } = renderHook(() => useLoadBalances(), { initialReduxState: { customTokens: { 2345: [extra] } } })
  await waitFor(() => expect(result.current[0]?.map((t) => t.tokenInfo.symbol)).toEqual(['BTC', 'EXTRA', 'USDC.g']))
  expect(result.current[0]?.[2]).toMatchObject({
    balance: '1234567',
    tokenInfo: { address: usdc.address, decimals: 6 },
  })
  expect(useTokenList).toHaveBeenCalledWith(undefined, false)
  expect(getERC20Balance).toHaveBeenCalledTimes(6)
  const targets = new Set(jest.mocked(getERC20Balance).mock.calls.map(([, target]) => target))
  expect(targets).toEqual(new Set([constants.AddressZero, extra.address, ...GOAT_MAINNET_TOKENS.map((t) => t.address)]))
})

it('deduplicates existing entries case-insensitively and preserves the pinned symbol and precision', () => {
  const duplicate = { ...extra, address: usdc.address.toLowerCase(), decimals: 18 }
  const { result } = renderHook(() => useTokens(), { initialReduxState: { customTokens: { 2345: [duplicate] } } })
  expect(result.current).toHaveLength(5)
  expect(result.current?.find((t) => t.address === usdc.address)).toEqual({ ...usdc, extensions: { custom: true } })
  expect(GOAT_MAINNET_TOKENS.map((t) => [t.symbol, t.decimals])).toEqual([
    ['WGBTC', 18],
    ['GOATED', 18],
    ['USDC.g', 6],
    ['USDT.g', 6],
  ])
  for (const token of GOAT_MAINNET_TOKENS) {
    expect(token.chainId).toBe(2345)
    expect(token.address).toBe(utils.getAddress(token.address))
    expect(token.logoURI).toBeUndefined()
  }
})

it('keeps previously added bridged tokens separate from the two GOAT stablecoins', () => {
  const previous = [
    { ...extra, address: '0x3022b87ac063DE95b1570F46f5e470F8B53112D8', symbol: 'USDC.e' },
    { ...extra, address: '0xE1AD845D93853fff44990aE0DcecD8575293681e', symbol: 'USDT' },
  ]
  const { result } = renderHook(() => useTokens(), { initialReduxState: { customTokens: { 2345: previous } } })
  expect(result.current).toHaveLength(7)
  expect(result.current).toEqual(
    expect.arrayContaining([
      ...previous,
      {
        chainId: 2345,
        address: '0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA',
        symbol: 'USDC.g',
        name: 'goatUSDC',
        decimals: 6,
      },
      {
        chainId: 2345,
        address: '0x88f811007a7D7440A8ca28b214e7774cf4a7F79f',
        symbol: 'USDT.g',
        name: 'goatUSDT',
        decimals: 6,
      },
    ]),
  )
})

it('never adds GOAT contracts to another chain or during chain initialization', () => {
  jest.mocked(useCurrentChain).mockReturnValue(undefined)
  const { result, rerender } = renderHook(() => useTokens())
  expect(result.current).toEqual([])
  jest.mocked(useCurrentChain).mockReturnValue({ ...GOAT_MAINNET_CHAIN, chainId: '48816' })
  rerender()
  expect(result.current?.map((t) => t.address)).toEqual([constants.AddressZero])
})

it.each([-6, 0, 8, 256, 999])(
  'marks a stale %i-decimal balance unusable without rewriting the saved token',
  async (decimals) => {
    jest
      .mocked(useMultiWeb3ReadOnly)
      .mockReturnValue(tokenProvider(6) as unknown as ReturnType<typeof useMultiWeb3ReadOnly>)
    jest.mocked(getERC20Balance).mockResolvedValue(BigNumber.from('1234567'))
    const saved = { ...extra, decimals }
    const { result } = renderHook(() => useLoadBalances(), { initialReduxState: { customTokens: { 2345: [saved] } } })
    await waitFor(() =>
      expect(result.current[0]?.[1]).toMatchObject({
        balance: '1234567',
        precisionError: expect.stringMatching(/Re-add/),
        tokenInfo: { decimals },
      }),
    )
    expect(result.current[0]?.[2].precisionError).toBeUndefined()
  },
)
