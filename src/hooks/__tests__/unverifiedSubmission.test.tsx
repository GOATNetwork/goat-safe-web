import { act, renderHook } from '@/tests/test-utils'
import type { providers } from 'ethers'
import { useAppSelector, useAppDispatch } from '@/store'
import { selectPendingTxs, setPendingTx, PendingStatus } from '@/store/pendingTxsSlice'
import { useImmediatelyExecutable } from '@/components/tx/SignOrExecuteForm/hooks'
import { readSubmission, watchSubmission, type Submission } from '@/services/tx/receipts'
import { TxEvent, txSubscribe } from '@/services/tx/txEvents'
import useTxPendingStatuses from '../useTxPendingStatuses'
import * as info from '../useSafeInfo'
import { buildMultisigTxId } from '@/utils/tx-id'
import { defaultSafeInfo } from '@/store/safeInfoSlice'

it('a mined but unverified receipt releases the 1/N queue immediately, retaining the journal for manual retry', async () => {
  const chainId = '2345',
    safeAddress = '0x' + '12'.repeat(20),
    hash = '0x' + '34'.repeat(32),
    expected = '0x' + '56'.repeat(32)
  const txId = buildMultisigTxId(safeAddress, expected)
  const safe = { ...defaultSafeInfo, threshold: 1, chainId }
  const spy = jest.spyOn(info, 'default').mockReturnValue({ safe, safeAddress, safeLoaded: true, safeLoading: false })
  const success = jest.fn()
  const unsubscribe = txSubscribe(TxEvent.SUCCESS, success)
  try {
    const { result } = renderHook(() => {
      useTxPendingStatuses()
      return { send: useAppDispatch(), pending: useAppSelector(selectPendingTxs), ready: useImmediatelyExecutable() }
    })
    act(() => {
      result.current.send(setPendingTx({ txId, chainId, safeAddress, txHash: hash, status: PendingStatus.PROCESSING }))
    })
    expect(result.current.ready).toBe(false)
    const record = { chainId, safeAddress, hash, expected, txId, status: 'pending', version: '1.5.0' } as Submission
    await act(async () => {
      watchSubmission(record, {
        wait: async () => ({ status: 1, transactionHash: hash, logs: [] }),
      } as unknown as providers.TransactionResponse)
    })
    expect(readSubmission(chainId, txId)?.status).toBe('unverified')
    expect(result.current.pending[txId]).toBeUndefined()
    expect(result.current.ready).toBe(true)
    expect(success).not.toHaveBeenCalled()
  } finally {
    unsubscribe()
    spy.mockRestore()
  }
})
