import { constants, utils } from 'ethers'
import { TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@/tests/test-utils'
import { defaultSafeInfo } from '@/store/safeInfoSlice'
import { getSafeABI } from '@/utils/safe-versions'
import { makeTxFromDetails } from '@/utils/transactions'
import { extractTxDetails } from '@/services/tx/extractTxInfo'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { buildMultisigTxId } from '@/utils/tx-id'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import * as magic from '@/services/tx/txMagicLink'
import { call, encodeBatch } from '@/services/tx/batch/calls'
import { resolveTransaction } from '@/services/tx/resolveTransaction'
import SingleTx from '@/components/transactions/SingleTx'
import ExpandableTransactionItem from '@/components/transactions/TxListItem/ExpandableTransactionItem'
import * as web3 from '../wallets/web3'
import useLoadTxHistory from '../loadables/useLoadTxHistory'
import useLoadTxQueue from '../loadables/useLoadTxQueue'
import * as interval from '../useIntervalCounter'
import useTxHistory from '../useTxHistory'

const chainId = '2345'
const safeAddress = '0x' + '44'.repeat(20)
const owner = '0x' + '11'.repeat(20)
const safe = {
  ...defaultSafeInfo,
  chainId,
  address: { value: safeAddress },
  owners: [{ value: owner }, { value: '0x' + '22'.repeat(20) }],
  threshold: 1,
  nonce: 5,
  version: '1.5.0',
}
const safeInfo = { data: safe, loading: false }
const hash = utils.id('historical batch')
const txId = buildMultisigTxId(safeAddress, hash)
const calls = ['1', '2'].map((value) => call({ to: owner, value, data: '0x' }))
const data = {
  to: getGoatCanonicalDeployments('1.4.1').multiSendCallOnly!.networkAddresses[chainId],
  operation: 1,
  nonce: 4,
  data: encodeBatch(calls),
  value: '0',
  gasToken: constants.AddressZero,
  refundReceiver: constants.AddressZero,
  safeTxGas: '0',
  baseGas: '0',
  gasPrice: '0',
}
const record = { data, signatures: { [owner]: '0x' + '11'.repeat(64) + '1b' }, timestamp: 1 }
const addedTxs = { [chainId]: { [safeAddress]: { [hash]: record } } }
const executed = { txId, safeTxHash: hash, txHash: utils.id('outer'), timestamp: 3, executor: owner }
const txHistory = { data: { [txId]: executed }, loading: false }
const iface = (version: string) => new utils.Interface(getSafeABI(version)!)
const outer = iface('1.5.0').encodeFunctionData('execTransaction', [
  data.to,
  0,
  data.data,
  1,
  0,
  0,
  0,
  constants.AddressZero,
  constants.AddressZero,
  '0x',
])
function event(version: string, key: string, name = 'ExecutionSuccess') {
  const abi = iface(version)
  return {
    ...abi.encodeEventLog(abi.getEvent(name), [key, 0]),
    address: safeAddress,
    blockNumber: 1,
    transactionHash: utils.id('outer' + key),
  }
}

afterEach(() => jest.restoreAllMocks())

it('loads both Safe event layouts, ignoring unrelated, removed and malformed logs', async () => {
  const legacy = event('1.3.0', hash)
  const current = event('1.5.0', utils.id('current'))
  const provider = {
    _isProvider: true,
    getLogs: jest
      .fn()
      .mockResolvedValue([
        { ...legacy, data: '0x' },
        { ...legacy, topics: [...legacy.topics, hash] },
        { ...current, removed: true },
        { ...current, address: owner },
        { ...current, topics: [utils.id('unknown'), hash] },
        legacy,
        event('1.4.1', utils.id('failure'), 'ExecutionFailure'),
        current,
      ]),
    getBlock: async () => ({ timestamp: 1 }),
    getTransaction: jest.fn().mockResolvedValue({ from: owner, to: safeAddress, data: outer }),
  }
  jest
    .spyOn(web3, 'useMultiWeb3ReadOnly')
    .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
  const { result } = renderHook(useLoadTxHistory, { initialReduxState: { safeInfo } })
  await waitFor(() => expect(result.current[0]).toBeDefined())
  const [history, error] = result.current
  expect(error).toBeUndefined()
  expect(provider.getLogs).toHaveBeenCalledWith({
    address: safeAddress,
    fromBlock: 0,
    toBlock: 'latest',
    topics: [[legacy.topics[0], iface('1.5.0').getEventTopic('ExecutionFailure')]],
  })
  expect(provider.getTransaction).toHaveBeenCalledTimes(2)
  expect(history![txId]).toMatchObject({
    safeTxHash: hash,
    txHash: legacy.transactionHash,
    decodedTxData: { nonce: 0, value: '0' },
  })
  expect(history![buildMultisigTxId(safeAddress, utils.id('current'))].decodedTxData?.nonce).toBe(2)
  expect(Object.keys(history!)).toHaveLength(2)
})

it('does not assign a relayer or a nested transaction’s outer calldata to a history entry', async () => {
  const first = event('1.4.1', hash)
  const nested = { ...event('1.4.1', utils.id('nested')), transactionHash: first.transactionHash }
  const relayed = event('1.5.0', utils.id('relayed'))
  const provider = {
    _isProvider: true,
    getLogs: async () => [first, nested, relayed],
    getBlock: async () => ({ timestamp: 1 }),
    getTransaction: async (id: string) => ({
      from: owner,
      to: id === relayed.transactionHash ? owner : safeAddress,
      data: outer,
    }),
  }
  jest
    .spyOn(web3, 'useMultiWeb3ReadOnly')
    .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
  const { result } = renderHook(useLoadTxHistory, { initialReduxState: { safeInfo } })
  await waitFor(() => expect(result.current[0]).toBeDefined())
  const entries = Object.values(result.current[0]!)
  expect(entries).toHaveLength(3)
  for (const entry of entries) expect(entry.decodedTxData).toBeUndefined()
})

it.each([true, false])('shows a verified historical batch with local record present: %s', async (local) => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  const initialReduxState = {
    safeInfo,
    addedTxs: local ? addedTxs : {},
    txHistory: { ...txHistory, data: { [txId]: { ...executed, decodedTxData: local ? undefined : data } } },
  }
  const { result } = renderHook(useTxHistory, { initialReduxState })
  await waitFor(() => expect(result.current.data).toHaveLength(1))
  const item = result.current.data[0]
  expect(item.details.txStatus).toBe(TransactionStatus.SUCCESS)
  expect(item.details.batchCalls).toEqual(calls)
  expect(item.details.txData?.trustedDelegateCallTarget).toBe(true)
  render(<ExpandableTransactionItem item={item} txDetails={item.details} />, { initialReduxState })
  expect(screen.getByText('Batch · 2 calls')).toBeInTheDocument()
  expect(screen.getByText('Batch details')).toBeInTheDocument()
  expect(screen.getByTestId('tx-status')).toHaveTextContent('Success')
  expect(screen.queryByText(/Unexpected delegate call/)).not.toBeInTheDocument()
})

it('does not attach mismatched local calls or trust an unknown on-chain delegate target', async () => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(utils.id('different transaction'))
  const history = { ...executed, decodedTxData: { ...data, to: owner } }
  const { result } = renderHook(useTxHistory, {
    initialReduxState: { safeInfo, addedTxs, txHistory: { ...txHistory, data: { [txId]: history } } },
  })
  await waitFor(() => expect(result.current.data).toHaveLength(1))
  const { details } = result.current.data[0]
  expect(details.txData).toMatchObject({ trustedDelegateCallTarget: false, hexData: data.data, to: { value: owner } })
  expect(details.batchCalls).toBeUndefined()
})

it.each([1, 2])('keeps expired single proposals read-only at threshold %i', async (threshold) => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  render(<SingleTx />, {
    routerProps: { query: { id: txId } },
    initialReduxState: { safeInfo: { ...safeInfo, data: { ...safe, threshold } }, addedTxs },
  })
  expect(await screen.findByText('Expired')).toBeInTheDocument()
  expect(screen.getByText(/already used nonce 4/)).toBeInTheDocument()
  expect(screen.getByText('Batch details')).toBeInTheDocument()
  expect(screen.getByTestId('tx-action-status')).toHaveTextContent('Nonce used')
  expect(
    screen.queryByText(/Awaiting|Can be executed|^Executed$|^Success$|^Replace$|^Confirm$|^Execute$/),
  ).not.toBeInTheDocument()
  expect(screen.queryByText(/Share signed file|Import signed files/)).not.toBeInTheDocument()
  expect(screen.queryByTestId('share-btn')).not.toBeInTheDocument()
})

it.each([5, 6])('keeps the share action and waiting status for live nonce %i', async (nonce) => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  const current = {
    ...record,
    data: { ...data, nonce, to: getGoatCanonicalDeployments('1.5.0').multiSendCallOnly!.networkAddresses[chainId] },
  }
  const details = await extractTxDetails(safeAddress, EternalSafeTransaction.fromRecord(current), safe)
  render(<ExpandableTransactionItem item={makeTxFromDetails(details)} txDetails={details} />, {
    initialReduxState: { safeInfo, addedTxs: { [chainId]: { [safeAddress]: { [hash]: current } } } },
  })
  expect(screen.getByTestId('tx-status')).toHaveTextContent('Awaiting execution')
  expect(screen.getByTestId('share-btn')).toBeInTheDocument()
  expect(screen.queryByText(/read-only/)).not.toBeInTheDocument()
})

it('shows the matching executed proposal as successful even after the nonce advances', async () => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  render(<SingleTx />, { routerProps: { query: { id: txId } }, initialReduxState: { safeInfo, addedTxs, txHistory } })
  expect(await screen.findByText('Success')).toBeInTheDocument()
  expect(screen.getByTestId('tx-action-status')).toHaveTextContent('Executed')
  expect(screen.queryByText('Expired')).not.toBeInTheDocument()
})

it.each(['absent', 'wrong hash', 'unreadable', 'SDK unavailable'])(
  'uses on-chain calls at a direct URL when the local record is %s',
  async (scenario) => {
    const key = jest.spyOn(magic, 'transactionKey').mockResolvedValue(utils.id('different'))
    if (scenario === 'SDK unavailable') key.mockRejectedValue(new Error('No SDK'))
    const local = { ...record, data: { ...data, to: owner } }
    if (scenario === 'unreadable') Object.assign(local, { isolated: [null] })
    const history = { ...executed, decodedTxData: data }
    render(<SingleTx />, {
      routerProps: { isReady: true, query: { id: txId } },
      initialReduxState: {
        safeInfo,
        addedTxs: scenario === 'absent' ? {} : { [chainId]: { [safeAddress]: { [hash]: local } } },
        txHistory: { ...txHistory, data: { [txId]: history } },
      },
    })
    expect(await screen.findByText('Success')).toBeInTheDocument()
    expect(screen.getByText('Batch details')).toBeInTheDocument()
    expect(screen.queryByText(/not saved on this device|Expired|Unexpected delegate call/)).not.toBeInTheDocument()
    expect(screen.queryByTestId('share-btn')).not.toBeInTheDocument()
    expect(screen.queryByText('Replace')).not.toBeInTheDocument()
  },
)

it('rejects execution evidence for a different Safe or transaction hash', async () => {
  await expect(resolveTransaction(owner, safe, hash, undefined, executed)).resolves.toBeUndefined()
  await expect(
    resolveTransaction(safeAddress, safe, hash, undefined, {
      ...executed,
      safeTxHash: utils.id('another proposal'),
    }),
  ).resolves.toBeUndefined()
  await act(async () => {
    render(<SingleTx />, {
      routerProps: { isReady: true, query: { id: buildMultisigTxId(owner, hash) } },
      initialReduxState: { safeInfo, addedTxs, txHistory },
    })
  })
  expect(screen.getByText(/does not match the selected Safe/)).toBeInTheDocument()
  expect(screen.queryByText('Success')).not.toBeInTheDocument()
})

it('keeps the import prompt for an unknown proposal after the history lookup finishes', async () => {
  await act(async () => {
    render(<SingleTx />, {
      routerProps: { isReady: true, query: { id: txId } },
      initialReduxState: { safeInfo, txHistory: { data: {}, loading: false } },
    })
  })
  expect(screen.getByText(/not saved on this device/)).toBeInTheDocument()
})

it.each(['missing transaction', 'missing block', 'rejected transaction', 'rejected block', 'both rejected'])(
  'retains the successful event and other history rows on %s',
  async (failure) => {
    const first = event('1.3.0', hash)
    const nextKey = utils.id('other transaction')
    const second = { ...event('1.5.0', nextKey), blockNumber: 2 }
    const provider = {
      _isProvider: true,
      getLogs: async () => [first, second],
      getBlock: async (height: number) => {
        if (height === 1 && failure === 'missing block') return null
        if (height === 1 && ['rejected block', 'both rejected'].includes(failure)) throw new Error('Block unavailable')
        return { timestamp: 10 }
      },
      getTransaction: async (key: string) => {
        if (key === first.transactionHash && failure === 'missing transaction') return null
        if (key === first.transactionHash && ['rejected transaction', 'both rejected'].includes(failure))
          throw new Error('Transaction unavailable')
        return { from: owner, to: safeAddress, data: outer }
      },
    }
    jest
      .spyOn(web3, 'useMultiWeb3ReadOnly')
      .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
    const { result } = renderHook(useLoadTxHistory, { initialReduxState: { safeInfo } })
    await waitFor(() => expect(result.current[0]).toBeDefined())
    const [history, error] = result.current
    expect(error).toBeUndefined()
    expect(history![buildMultisigTxId(safeAddress, nextKey)]).toMatchObject({
      timestamp: 10000,
      executor: owner,
      decodedTxData: { data: data.data, nonce: 1 },
    })
    const partial = history![txId]
    const hasBlock = failure.includes('transaction')
    const hasTx = failure.includes('block')
    expect(partial.txHash).toBe(first.transactionHash)
    expect(partial.timestamp).toBe(hasBlock ? 10000 : undefined)
    expect(partial.executor).toBe(hasTx ? owner : undefined)
    expect(partial.decodedTxData?.data).toBe(hasTx ? data.data : undefined)
    render(<SingleTx />, {
      routerProps: { isReady: true, query: { id: txId } },
      initialReduxState: { safeInfo, txHistory: { data: history, loading: false } },
    })
    expect(await screen.findByText('Success')).toBeInTheDocument()
    if (!hasTx) fireEvent.click(screen.getByTestId('tx-status'))
    expect(await screen.findByText(/Execution confirmed/)).toBeInTheDocument()
    expect(!!screen.queryByText('Batch details')).toBe(hasTx)
    expect(!!screen.queryByTestId('tx-executed-at')).toBe(hasBlock)
    expect(!!screen.queryByTestId('executor')).toBe(hasTx)
    expect(screen.queryByTestId('share-btn')).not.toBeInTheDocument()
  },
)

it.each([true, false])('loads the local queue independently of history loading=%s', async (loading) => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  jest.spyOn(web3, 'useWeb3ReadOnly').mockReturnValue({} as ReturnType<typeof web3.useWeb3ReadOnly>)
  jest.spyOn(web3, 'getWeb3ReadOnly').mockReturnValue(undefined)
  const live = { ...record, data: { ...data, nonce: safe.nonce } }
  const { result } = renderHook(useLoadTxQueue, {
    initialReduxState: {
      safeInfo,
      addedTxs: { [chainId]: { [safeAddress]: { [hash]: live, [utils.id('expired')]: record } } },
      txHistory: { data: undefined, loading, error: loading ? undefined : 'Lookup failed' },
    },
  })
  await waitFor(() => expect(result.current[0]).toHaveLength(1))
  expect(result.current[2]).toBe(false)
  const details = result.current[0]![0].details
  expect(details.verificationError).toBeDefined()
  expect(details.detailedExecutionInfo.confirmations).toHaveLength(0)
})

it('restores partial history metadata on the next poll without duplicating the execution', async () => {
  const poll = jest.spyOn(interval, 'default').mockReturnValue([0, jest.fn()])
  const provider = {
    _isProvider: true,
    getLogs: async () => [event('1.3.0', hash)],
    getBlock: jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ timestamp: 10 }),
    getTransaction: jest.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({
      from: owner,
      to: safeAddress,
      data: outer,
    }),
  }
  jest
    .spyOn(web3, 'useMultiWeb3ReadOnly')
    .mockReturnValue(provider as unknown as ReturnType<typeof web3.useMultiWeb3ReadOnly>)
  const { result, rerender } = renderHook(useLoadTxHistory, { initialReduxState: { safeInfo } })
  await waitFor(() => expect(result.current[0]?.[txId]).toBeDefined())
  expect(result.current[0]![txId].executor).toBeUndefined()
  poll.mockReturnValue([1, jest.fn()])
  rerender()
  await waitFor(() =>
    expect(result.current[0]?.[txId]).toMatchObject({
      executor: owner,
      timestamp: 10000,
      decodedTxData: { data: data.data },
    }),
  )
  expect(Object.keys(result.current[0]!)).toEqual([txId])
})

it('keeps a matching local batch visible when only its execution log is available', async () => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
  const entry = await resolveTransaction(safeAddress, safe, hash, EternalSafeTransaction.fromRecord(record), {
    txId,
    safeTxHash: hash,
    txHash: executed.txHash,
  })
  expect(entry?.details).toMatchObject({
    txStatus: TransactionStatus.SUCCESS,
    txHash: executed.txHash,
    batchCalls: calls,
  })
  expect(entry?.details.executedAt).toBeUndefined()
  expect(entry?.details.detailedExecutionInfo.executor).toBeUndefined()
})

it('never associates the wrong local calls with an execution that has no calldata', async () => {
  jest.spyOn(magic, 'transactionKey').mockResolvedValue(utils.id('different'))
  const entry = await resolveTransaction(safeAddress, safe, hash, EternalSafeTransaction.fromRecord(record), executed)
  expect(entry?.details).toMatchObject({ txStatus: TransactionStatus.SUCCESS, txHash: executed.txHash })
  expect(entry?.details.batchCalls).toBeUndefined()
  expect(entry?.details.txData).toBeUndefined()
  expect(entry?.details.detailedExecutionInfo.confirmations).toHaveLength(0)
})
