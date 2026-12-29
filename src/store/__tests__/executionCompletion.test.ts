import { makeStore } from '..'
import { HYDRATE_ACTION } from '../storeHydrator'
import { txHistorySlice, reconcileHistory } from '../txHistorySlice'
import { clearPendingTx, PendingStatus, setPendingTx } from '../pendingTxsSlice'
import { txSubscribe, TxEvent } from '@/services/tx/txEvents'
import * as receipts from '@/services/tx/receipts'

const safeAddress = '0x' + 'aB'.repeat(20),
  chainId = '2345',
  safeTxHash = '0x' + 'aa'.repeat(32),
  txHash = '0x' + '33'.repeat(32)
const old = 'multisig_' + safeAddress + '_' + safeTxHash,
  txId = old.toLowerCase()
const pending = { chainId, safeAddress, status: PendingStatus.PROCESSING, txHash }
const item = { txId, chainId, safeAddress, txHash, safeTxHash, nonce: 4 }
const journal = {
  txId,
  chainId,
  safeAddress,
  hash: txHash,
  expected: safeTxHash,
  status: 'pending',
} as receipts.Submission
const history = (entry = item) => txHistorySlice.actions.set({ loading: false, data: { [entry.txId]: entry } })
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})
test('hydrate migrates all old mixed case keys and clear removes aliases', () => {
  const store = makeStore()
  const payload = { pendingTxs: { [old]: pending, [txId]: pending } }
  store.dispatch({ type: HYDRATE_ACTION, payload })
  expect(Object.keys(store.getState().pendingTxs)).toEqual([txId])
  store.dispatch({ type: HYDRATE_ACTION, payload: { pendingTxs: { [old]: pending } }, meta: { changed: 'pendingTxs' } })
  expect(Object.keys(store.getState().pendingTxs)).toEqual([txId])
  store.dispatch(clearPendingTx({ txId: old }))
  expect(store.getState().pendingTxs).toEqual({})
})
test.each([true, false])('completes immediately and once over three polls, history first %s', (first) => {
  jest.useFakeTimers()
  const read = jest.spyOn(receipts, 'readSubmission').mockReturnValue(journal)
  const store = makeStore(),
    notify = jest.fn()
  const unsubscribe = txSubscribe(TxEvent.SUCCESS, notify)
  store.dispatch(setPendingTx({ ...pending, txId: old }))
  if (first) store.dispatch(history())
  expect(notify).not.toHaveBeenCalled()
  read.mockReturnValue({ ...journal, status: 'success' })
  store.dispatch(reconcileHistory())
  if (!first) {
    expect(notify).not.toHaveBeenCalled()
    store.dispatch(history())
  }
  expect(store.getState().pendingTxs).toEqual({})
  expect(notify).toHaveBeenCalledTimes(1)
  const poll = setInterval(() => store.dispatch(history()), 15000)
  jest.advanceTimersByTime(45000)
  expect(notify).toHaveBeenCalledTimes(1)
  clearInterval(poll)
  unsubscribe()
})
test('unverified journal, conflicting chain, Safe or submission do not report success', () => {
  const read = jest.spyOn(receipts, 'readSubmission')
  const store = makeStore(),
    notify = jest.fn()
  const unsubscribe = txSubscribe(TxEvent.SUCCESS, notify)
  store.dispatch(setPendingTx({ ...pending, txId }))
  for (const status of ['pending', 'failure', 'reverted', 'cancelled', 'unverified'] as const) {
    read.mockReturnValue({ ...journal, status })
    store.dispatch(history())
  }
  read.mockReturnValue({ ...journal, status: 'success' })
  for (const entry of [
    { ...item, chainId: '1' },
    { ...item, safeAddress: '0x00' },
    { ...item, txHash: '0x01' },
    { ...item, safeTxHash: '0x02' },
  ])
    store.dispatch(history(entry))
  expect(notify).not.toHaveBeenCalled()
  expect(store.getState().pendingTxs[txId]).toBeDefined()
  read.mockReturnValue({ ...journal, status: 'success', replacement: '0x01' })
  store.dispatch(history({ ...item, txHash: '0x01' }))
  expect(notify).toHaveBeenCalledTimes(1)
  unsubscribe()
})
