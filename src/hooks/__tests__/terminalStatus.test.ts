import useTransactionStatus from '../useTransactionStatus'
import useIsPending from '../useIsPending'
import { renderHook } from '@testing-library/react'
import { TransactionStatus, type TransactionSummary } from '@safe-global/safe-gateway-typescript-sdk'
jest.mock('@/hooks/useSafeInfo', () => () => ({ safe: { nonce: 5 } }))
jest.mock('@/hooks/wallets/useWallet', () => () => null)
jest.mock('@/store', () => ({ useAppSelector: () => ({ status: 'PROCESSING' }) }))
jest.mock('@/components/transactions/GroupedTxListItems/ReplaceTxHoverProvider', () => ({
  ReplaceTxHoverContext: require('react').createContext({ replacedTxIds: ['test'] }),
}))
test.each([TransactionStatus.SUCCESS, TransactionStatus.CANCELLED, TransactionStatus.FAILED])(
  'terminal status %s outranks pending and replacement hover',
  (txStatus) => {
    const { result } = renderHook(() => ({
      label: useTransactionStatus({ id: 'test', txStatus } as TransactionSummary),
      pending: useIsPending('test', txStatus),
    }))
    expect(result.current.label.toUpperCase()).toBe(txStatus)
    expect(result.current.pending).toBe(false)
  },
)
