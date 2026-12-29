import { TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import { act, fireEvent, render, screen, waitFor } from '@/tests/test-utils'
import { tokenProvider } from '@/tests/tokenProvider'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import useBalances from '@/hooks/useBalances'
import useSpendingLimitGas from '@/hooks/useSpendingLimitGas'
import useSpendingLimit from '@/hooks/useSpendingLimit'
import { createNewSpendingLimitTx, createTx, dispatchSpendingLimitTxExecution } from '@/services/tx/tx-sender'
import SignOrExecuteForm, { type SignOrExecuteProps } from '@/components/tx/SignOrExecuteForm'
import { TokenTransferType } from '..'
import ReviewTokenTx from '../ReviewTokenTx'
import { ReviewSpendingLimit } from '../../NewSpendingLimit/ReviewSpendingLimit'

jest.mock('@/hooks/wallets/web3', () => ({ ...jest.requireActual('@/hooks/wallets/web3'), useWeb3ReadOnly: jest.fn() }))
jest.mock('@/hooks/useBalances', () => jest.fn())
jest.mock('@/hooks/useSpendingLimit', () => jest.fn())
jest.mock('@/hooks/useSpendingLimitGas', () => jest.fn(() => ({})))
jest.mock('@/hooks/useChainId', () => ({ __esModule: true, default: () => '2345', useChainId: () => '2345' }))
jest.mock('@/hooks/useSafeInfo', () => () => ({ safeAddress: '0x' + '33'.repeat(20), safe: { chainId: '2345' } }))
jest.mock('@/hooks/wallets/useOnboard', () => () => ({}))
jest.mock('@/components/tx/SignOrExecuteForm', () => jest.fn(() => <div>Ready to sign</div>))
jest.mock('@/components/tx/AdvancedParams', () => ({
  __esModule: true,
  default: () => null,
  useAdvancedParams: () => [{}],
}))
jest.mock('@/components/tx/WrongChainWarning', () => ({ WrongChainWarning: () => null }))
jest.mock('@/components/tx/SendToBlock', () => () => null)
jest.mock('@/services/tx/tx-sender', () => ({
  createTx: jest.fn(async () => ({})),
  createNewSpendingLimitTx: jest.fn(async () => ({})),
  dispatchSpendingLimitTxExecution: jest.fn(),
}))

const tokenAddress = '0x' + '11'.repeat(20)
const recipient = '0x' + '22'.repeat(20)
function balances(decimals: number) {
  const tokenInfo = {
    address: tokenAddress,
    type: TokenType.ERC20,
    name: 'Token',
    symbol: 'TST',
    logoUri: '',
    decimals,
  }
  jest.mocked(useBalances).mockReturnValue({
    loading: false,
    balances: [{ tokenInfo, balance: '9999999999999999', fiatBalance: '', fiatConversion: '' }],
  })
  jest.mocked(useSpendingLimit).mockReturnValue({
    token: tokenInfo,
    beneficiary: recipient,
    spent: '0',
    amount: '999999999999',
    lastResetMin: '0',
    resetTimeMin: '0',
    nonce: '1',
  })
}
function review(flow: string, decimals: number, amount = '1') {
  const common = { tokenAddress, amount, tokenDecimals: decimals }
  if (flow === 'create') return <ReviewSpendingLimit params={{ ...common, beneficiary: recipient, resetTime: '0' }} />
  const type = flow === 'spend' ? TokenTransferType.spendingLimit : TokenTransferType.multiSig
  return <ReviewTokenTx params={{ ...common, recipient, type }} onSubmit={jest.fn()} />
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useWeb3ReadOnly).mockReturnValue(tokenProvider(6))
  balances(6)
})

describe.each(['transfer', 'create', 'spend'])('%s', (flow) => {
  it.each([0, 8, -6, 999])('blocks a stale %i-decimal token before building or estimating gas', async (decimals) => {
    balances(decimals)
    render(review(flow, decimals))
    await screen.findByText(/Re-add/)
    expect(createTx).not.toHaveBeenCalled()
    expect(createNewSpendingLimitTx).not.toHaveBeenCalled()
    expect(useSpendingLimitGas).not.toHaveBeenCalled()
    expect(SignOrExecuteForm).not.toHaveBeenCalled()
    expect(dispatchSpendingLimitTxExecution).not.toHaveBeenCalled()
  })

  it('refuses to reinterpret a previously entered amount after a precision change', async () => {
    render(review(flow, 8))
    await screen.findByText(/precision changed/)
    expect(screen.queryByText(/Submit|Ready to sign/)).toBeNull()
  })

  it('refuses a removed token and a failed conversion', async () => {
    const view = render(review(flow, 6, '0.0000001'))
    await screen.findByText(/at most 6/)
    jest.mocked(useBalances).mockReturnValue({ loading: false, balances: [] })
    view.rerender(review(flow, 6))
    expect(screen.getByText(/Token unavailable/)).toBeInTheDocument()
    expect(screen.queryByText(/Submit|Ready to sign/)).toBeNull()
  })
})

it.each(['transfer', 'create'])('rechecks valid zero-decimal %s just before signing', async (flow) => {
  const rpc = tokenProvider(0)
  jest.mocked(useWeb3ReadOnly).mockReturnValue(rpc)
  balances(0)
  render(review(flow, 0))
  await screen.findByText('Ready to sign')
  if (flow === 'transfer')
    expect(createTx).toHaveBeenCalledWith(
      expect.objectContaining({ to: tokenAddress, data: expect.stringMatching(/0{63}1$/) }),
      undefined,
    )
  else expect(createNewSpendingLimitTx).toHaveBeenCalledWith(expect.anything(), [], '2345', 0, undefined)
  const props = jest.mocked(SignOrExecuteForm).mock.calls[0][0] as SignOrExecuteProps
  rpc.state.decimals = 6
  await expect(props.beforeSubmit!()).rejects.toThrow(/contract reports 6/)
})

it('uses exact allowance units and refuses a precision change before dispatch', async () => {
  const rpc = tokenProvider(6)
  jest.mocked(useWeb3ReadOnly).mockReturnValue(rpc)
  render(review('spend', 6, '1.2300'))
  const button = await screen.findByText('Submit')
  expect(useSpendingLimitGas).toHaveBeenCalledWith(expect.objectContaining({ amount: '1230000', token: tokenAddress }))
  rpc.state.decimals = 8
  fireEvent.click(button)
  await screen.findByText(/Error submitting/)
  expect(dispatchSpendingLimitTxExecution).not.toHaveBeenCalled()
  rpc.state.decimals = 6
  fireEvent.click(button)
  await waitFor(() => expect(dispatchSpendingLimitTxExecution).toHaveBeenCalledTimes(1))
})

it('does not substitute the native token when the allowance disappears', async () => {
  jest.mocked(useSpendingLimit).mockReturnValue(undefined)
  render(review('spend', 6))
  await screen.findByText(/Spending limit unavailable/)
  expect(screen.queryByText('Submit')).toBeNull()
})

it('does not dispatch an allowance after the review closes during a precision recheck', async () => {
  const rpc = tokenProvider(6)
  jest.mocked(useWeb3ReadOnly).mockReturnValue(rpc)
  const view = render(review('spend', 6))
  const submit = await screen.findByText('Submit')
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  jest.spyOn(rpc, 'getNetwork').mockImplementationOnce(async () => {
    await pending
    return { chainId: 2345, name: 'goat' }
  })
  fireEvent.click(submit)
  expect(rpc.getNetwork).toHaveBeenCalled()
  view.unmount()
  await act(async () => {
    release()
  })
  expect(dispatchSpendingLimitTxExecution).not.toHaveBeenCalled()
})
