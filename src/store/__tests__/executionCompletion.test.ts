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
const alternateHash = '0x' + '99'.repeat(32)
function track(record: receipts.Submission | null) {
  const read = jest.spyOn(receipts, 'readSubmission').mockReturnValue(record)
  const store = makeStore()
  const notify = jest.fn()
  const unsubscribe = txSubscribe(TxEvent.SUCCESS, notify)
  store.dispatch(setPendingTx({ ...pending, txId }))
  return { store, notify, unsubscribe, read }
}
test('a different chain, Safe or Safe transaction cannot release this attempt', () => {
  const { store, notify, unsubscribe } = track({ ...journal, status: 'success' })
  for (const entry of [
    { ...item, chainId: '1' },
    { ...item, safeAddress: '0x00' },
    { ...item, safeTxHash: '0x02' },
  ]) {
    store.dispatch(history(entry))
    expect(store.getState().pendingTxs[txId]).toBeDefined()
  }
  expect(notify).not.toHaveBeenCalled()
  unsubscribe()
})
test.each(['failure', 'reverted', 'cancelled', 'unverified'] as const)(
  '%s never credits local success, even when history confirms the proposal',
  (status) => {
    const { store, notify, unsubscribe } = track({ ...journal, status })
    store.dispatch(history())
    expect(store.getState().pendingTxs).toEqual({})
    expect(notify).not.toHaveBeenCalled()
    unsubscribe()
  },
)
test.each([journal, null, { ...journal, status: 'success' as const }])(
  'another execution releases pending without a local success %#',
  (record) => {
    const { store, notify, unsubscribe } = track(record)
    store.dispatch(history({ ...item, txHash: alternateHash }))
    expect(store.getState().pendingTxs).toEqual({})
    store.dispatch(reconcileHistory())
    expect(notify).not.toHaveBeenCalled()
    unsubscribe()
  },
)
test('a known replacement waits for the matching verified receipt', () => {
  const replacement = { ...journal, replacement: alternateHash }
  const { store, notify, unsubscribe, read } = track(replacement)
  store.dispatch(history({ ...item, txHash: alternateHash }))
  expect(store.getState().pendingTxs[txId]).toBeDefined()
  expect(notify).not.toHaveBeenCalled()
  read.mockReturnValue({ ...replacement, status: 'success' })
  store.dispatch(reconcileHistory())
  expect(store.getState().pendingTxs).toEqual({})
  expect(notify).toHaveBeenCalledTimes(1)
  unsubscribe()
})
test('unverified terminal attempt releases only its own pending entry even without history', () => {
  const { store, notify, unsubscribe, read } = track(journal)
  const unverified = { ...journal, status: 'unverified' as const }
  for (const other of [
    journal,
    { ...unverified, hash: alternateHash },
    { ...unverified, safeAddress: '0x00' },
    { ...unverified, expected: '0x00' },
    { ...unverified, chainId: '1' },
    { ...unverified, txId: 'other' },
  ]) {
    read.mockReturnValue(other)
    store.dispatch(reconcileHistory())
    expect(store.getState().pendingTxs[txId]).toBeDefined()
  }
  read.mockReturnValue(unverified)
  store.dispatch(reconcileHistory())
  expect(store.getState().pendingTxs).toEqual({})
  expect(notify).not.toHaveBeenCalled()
  unsubscribe()
})

test('a pending attempt that has no execution hash cannot claim an unrelated SUCCESS', () => {
  const { store, notify, unsubscribe } = track(null)
  store.dispatch(setPendingTx({ chainId, safeAddress, txId, status: PendingStatus.SUBMITTING }))
  store.dispatch(history())
  expect(store.getState().pendingTxs).toEqual({})
  expect(notify).not.toHaveBeenCalled()
  unsubscribe()
})
