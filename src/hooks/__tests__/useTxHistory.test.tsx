import { constants, utils } from 'ethers'
import { TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
import { render, renderHook, screen, waitFor } from '@/tests/test-utils'
import { defaultSafeInfo } from '@/store/safeInfoSlice'
import { getSafeABI } from '@/utils/safe-versions'
import { makeTxFromDetails } from '@/utils/transactions'
import { extractTxDetails } from '@/services/tx/extractTxInfo'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { buildMultisigTxId } from '@/utils/tx-id'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import * as magic from '@/services/tx/txMagicLink'
import { call, encodeBatch } from '@/services/tx/batch/calls'
import SingleTx from '@/components/transactions/SingleTx'
import ExpandableTransactionItem from '@/components/transactions/TxListItem/ExpandableTransactionItem'
import * as web3 from '../wallets/web3'
import useLoadTxHistory from '../loadables/useLoadTxHistory'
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
