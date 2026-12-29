import { act, render, renderHook, waitFor } from '@/tests/test-utils'
import { constants } from 'ethers'
import { TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
import { partiallyDecodedTransaction } from '@/utils/transactions'
import { useAppSelector } from '@/store'
import { selectNotifications } from '@/store/notificationsSlice'
import { TxEvent, txDispatch } from '@/services/tx/txEvents'
import { GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
import * as chains from '@/hooks/useChains'
import useTxNotifications from '@/hooks/useTxNotifications'
import TxSummary from '.'
import type { TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'

jest.mock('@/components/transactions/SignTxButton', () => () => null)
jest.mock('@/components/transactions/ExecuteTxButton', () => () => null)
const safeAddress = '0x' + '11'.repeat(20)
const payment = {
  to: '0x' + '22'.repeat(20),
  operation: 0,
  data: '0x',
  value: '1',
  nonce: 1,
  baseGas: '0',
  safeTxGas: '0',
  gasPrice: '0',
  gasToken: constants.AddressZero,
  refundReceiver: constants.AddressZero,
}
const entry: TxHistoryItem = {
  txId: 'tx1',
  safeAddress,
  chainId: '2345',
  safeTxHash: constants.HashZero,
  txHash: '0x' + '44'.repeat(32),
  nonce: 1,
  decodedTxData: payment,
}

beforeEach(() => {
  jest.spyOn(chains, 'useCurrentChain').mockReturnValue(GOAT_MAINNET_CHAIN)
})
afterEach(() => {
  jest.restoreAllMocks()
})
it.each([TransactionStatus.SUCCESS, TransactionStatus.AWAITING_CONFIRMATIONS])(
  'shows 1 wei and the recipient in a collapsed %s row',
  (status) => {
    const item = partiallyDecodedTransaction(entry, safeAddress)
    item.transaction.txStatus = status
    item.details.txStatus = status
    const { getByTestId } = render(<TxSummary item={item} txDetails={item.details} />)
    expect(getByTestId('tx-info')).toHaveTextContent('0.000000000000000001 BTC → 0x2222...2222')
  },
)
it.each([undefined, { ...payment, operation: 1 }, { ...payment, data: '0xabcd' }, { ...payment, value: '0' }])(
  'does not infer a payment for incomplete or nonpayment data %#',
  (decodedTxData) => {
    const item = partiallyDecodedTransaction({ ...entry, decodedTxData }, safeAddress)
    const { getByTestId } = render(<TxSummary item={item} txDetails={item.details} />)
    expect(getByTestId('tx-info')).not.toHaveTextContent('BTC')
  },
)
it('appends native payment details to success notices using only the source chain and execution data', async () => {
  jest.spyOn(chains, 'useCurrentChain').mockReturnValue({
    ...GOAT_MAINNET_CHAIN,
    chainId: '1',
    nativeCurrency: { ...GOAT_MAINNET_CHAIN.nativeCurrency, symbol: 'ETH' },
  })
  const { result } = renderHook(() => {
    useTxNotifications()
    return useAppSelector(selectNotifications)
  })
  await act(async () => {
    txDispatch(TxEvent.SUCCESS, entry)
    txDispatch(TxEvent.SUCCESS, { ...entry, txId: 'tx2', safeTxHash: '0x' + '55'.repeat(32), decodedTxData: undefined })
  })
  await waitFor(() => expect(result.current).toHaveLength(2))
  const notice = result.current.find((n) => n.groupKey === 'tx1')
  expect(notice?.title).toContain('Nonce 1')
  expect(notice?.message).toContain('0.000000000000000001 BTC → 0x2222...2222')
  expect(result.current.find((n) => n.groupKey === 'tx2')?.message).toEqual('Successfully executed.')
})
