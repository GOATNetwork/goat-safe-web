import { BigNumber, constants, utils, type providers } from 'ethers'
import { receiptOutcome, recoverSubmission, readSubmission, watchSubmission, type Submission } from '../receipts'
import { updateApprovalTxs } from '@/components/tx/ApprovalEditor/utils/approvals'
import { ApprovalModule } from '@/services/security/modules/ApprovalModule'
import type { ApprovalInfo } from '@/components/tx/ApprovalEditor/hooks/useApprovalInfos'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { call, encodeBatch, versions } from './calls'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import { waitFor } from '@testing-library/react'

const safeAddress = '0x' + '22'.repeat(20)
const spender = '0x' + '11'.repeat(20)
const expected = utils.id('safe transaction')
const version = '1.5.0'
const submission = (id: string): Submission => ({
  safeAddress,
  version,
  expected,
  hash: utils.id(id),
  sender: spender,
  submittedBlock: 1,
  submittedAt: 1,
  chainId: '2345',
  status: 'pending',
  txId: id,
})
function event(v: string, fail = false) {
  const name = fail ? 'ExecutionFailure' : 'ExecutionSuccess'
  const iface = new utils.Interface([
    'event ' + name + '(bytes32 ' + (v === '1.3.0' ? '' : 'indexed ') + 'txHash,uint256 payment)',
  ])
  return { ...iface.encodeEventLog(name, [expected, 0]), address: safeAddress }
}
const receipt = (...logs: unknown[]) =>
  ({ status: 1, logs, transactionHash: utils.id('outer') } as providers.TransactionReceipt)
it.each(versions)('requires matching address, hash, status and unambiguous %s execution event', (v) => {
  const spec = { safeAddress, expected, version: v }
  const success = event(v)
  expect(receiptOutcome(spec, receipt(success))).toBe('success')
  expect(receiptOutcome(spec, receipt(event(v, true)))).toBe('failure')
  expect(receiptOutcome(spec, receipt(success, event(v, true)))).toBe('unverified')
  expect(receiptOutcome({ ...spec, expected: constants.HashZero }, receipt(success))).toBe('unverified')
  expect(receiptOutcome(spec, receipt({ ...success, address: spender }))).toBe('unverified')
  expect(receiptOutcome(spec, receipt())).toBe('unverified')
  expect(receiptOutcome(spec, { ...receipt(success), status: 0 })).toBe('reverted')
})
it('checks replacement receipts and recovers pending broadcast hashes after reload', async () => {
  const record = submission('replacement')
  const response = {
    wait: jest
      .fn()
      .mockRejectedValue({ code: 'TRANSACTION_REPLACED', reason: 'repriced', receipt: receipt(event(version, true)) }),
  }
  watchSubmission(record, response as unknown as providers.TransactionResponse)
  await waitFor(() =>
    expect(readSubmission('2345', record.txId)).toMatchObject({ status: 'failure', replacement: utils.id('outer') }),
  )
  expect(response.wait).toHaveBeenCalledTimes(1)
  const restored = submission('restored')
  const rpc = {
    getNetwork: async () => ({ chainId: 2345 }),
    getTransactionReceipt: async () => ({ ...receipt(event(version)), transactionHash: restored.hash }),
  }
  await recoverSubmission(rpc as unknown as providers.JsonRpcProvider, restored)
  expect(readSubmission('2345', restored.txId)?.status).toBe('success')
})
it('edits only the requested token, method and index even for identical repeated approvals', () => {
  const iface = new utils.Interface([
    'function approve(address,uint256)',
    'function increaseAllowance(address,uint256)',
  ])
  const first = call({
    to: safeAddress,
    value: '0',
    data: iface.encodeFunctionData('increaseAllowance', [spender, 10]),
  })
  const second = call({ to: spender, value: '0', data: iface.encodeFunctionData('approve', [spender, 20]) })
  const calls = [first, second, second]
  const tx = new EternalSafeTransaction(
    {
      to: getGoatCanonicalDeployments(version).multiSendCallOnly!.networkAddresses['2345'],
      operation: 1,
      value: '0',
      data: encodeBatch(calls),
      nonce: 1,
      gasPrice: '0',
      baseGas: '0',
      safeTxGas: '0',
      gasToken: constants.AddressZero,
      refundReceiver: constants.AddressZero,
    },
    {},
    1,
  )
  const infos = new ApprovalModule()
    .scanTransaction({ safeTransaction: tx })
    .payload!.map((a) => ({ ...a, amountFormatted: a.amount.toString(), tokenInfo: { decimals: 0 } })) as ApprovalInfo[]
  expect(infos.map((i) => i.txIndex)).toEqual([0, 1, 2])
  const next = updateApprovalTxs(['10', '99', '20'], infos, calls)
  expect(next).toEqual([first, { ...second, data: iface.encodeFunctionData('approve', [spender, 99]) }, second])
  expect(() => updateApprovalTxs(['10', '99', '20'], infos, [second, first, second])).toThrow()
  expect(
    iface.decodeFunctionData('increaseAllowance', updateApprovalTxs(['55', '20', '20'], infos, calls)[0].data)[1],
  ).toEqual(BigNumber.from(55))
})

it.each(versions)(
  'matches a replacement via logs on pruned RPC for %s without inferring success from nonce',
  async (version) => {
    const record = { ...submission('pruned ' + version), version, nonce: 1 }
    const replacement = utils.id('replacement ' + version)
    const log = { ...event(version), transactionHash: replacement }
    const provider = {
      getNetwork: async () => ({ chainId: 2345 }),
      getTransactionReceipt: jest.fn(async (hash: string) =>
        hash === replacement ? { ...receipt(log), transactionHash: replacement } : null,
      ),
      getTransactionCount: jest.fn(async (_: string, tag: string) => {
        if (tag === 'latest') return 2
        throw new Error('missing trie node')
      }),
      getBlockNumber: async () => 500,
      getLogs: jest.fn(async () => [log]),
      getTransaction: async () => ({ from: record.sender, nonce: record.nonce, hash: replacement }),
    }
    await recoverSubmission(provider as unknown as providers.JsonRpcProvider, record)
    expect(provider.getLogs).toHaveBeenCalledWith(
      expect.objectContaining({ address: safeAddress, fromBlock: 1, toBlock: 500 }),
    )
    expect(provider.getTransactionCount).toHaveBeenCalledTimes(1)
    expect(readSubmission('2345', record.txId)).toMatchObject({ status: 'success', replacement })
  },
)
it('pauses on unavailable historical state and ignores unrelated execution events', async () => {
  const record = { ...submission('pruned unresolved'), nonce: 1 }
  const provider = {
    getNetwork: async () => ({ chainId: 2345 }),
    getTransactionReceipt: jest.fn(async () => null),
    getTransactionCount: async (_: string, tag: string) => {
      if (tag === 'latest') return 2
      throw new Error('missing trie node')
    },
    getBlockNumber: async () => 500,
    getLogs: async () => [{ ...event(version), address: spender, transactionHash: utils.id('unrelated') }],
  }
  const rpc = provider as unknown as providers.JsonRpcProvider
  await recoverSubmission(rpc, record)
  expect(record.status).toBe('unverified')
  await recoverSubmission(rpc, record)
  expect(provider.getTransactionReceipt).toHaveBeenCalledTimes(1)
})
it('does not poll a mined but unverified receipt until manual retry', async () => {
  const record = submission('unverified')
  const read = jest
    .fn()
    .mockResolvedValueOnce({ ...receipt(), transactionHash: record.hash })
    .mockResolvedValue({ ...receipt(event(version)), transactionHash: record.hash })
  const rpc = {
    getNetwork: async () => ({ chainId: 2345 }),
    getTransactionReceipt: read,
  } as unknown as providers.JsonRpcProvider
  await recoverSubmission(rpc, record)
  expect(record.status).toBe('unverified')
  await recoverSubmission(rpc, record)
  expect(read).toHaveBeenCalledTimes(1)
  await recoverSubmission(rpc, record, true)
  expect(readSubmission('2345', record.txId)?.status).toBe('success')
  expect(read).toHaveBeenCalledTimes(2)
})

it.each(['different sender', 'different nonce', 'missing transaction'])(
  'never credits a log from another execution as a replacement (%s)',
  async (reason) => {
    const record = { ...submission('other ' + reason), nonce: 1 }
    const outer = utils.id('other executor')
    const log = { ...event(version), transactionHash: outer }
    const provider = {
      getNetwork: async () => ({ chainId: 2345 }),
      getBlockNumber: async () => 500,
      getTransactionCount: async () => 2,
      getLogs: async () => [log],
      getTransactionReceipt: async (hash: string) =>
        hash === outer ? { ...receipt(log), transactionHash: outer } : null,
      getTransaction: async () =>
        reason === 'missing transaction'
          ? null
          : {
              hash: outer,
              from: reason === 'different sender' ? safeAddress : record.sender,
              nonce: reason === 'different nonce' ? 2 : 1,
            },
    }
    await recoverSubmission(provider as unknown as providers.JsonRpcProvider, record)
    expect(readSubmission('2345', record.txId)?.status).toBe('unverified')
    expect(readSubmission('2345', record.txId)?.replacement).toBeUndefined()
  },
)

it('does not accept a matching Safe log from a receipt returned for the wrong hash', async () => {
  const record = submission('wrong outer hash')
  const provider = {
    getNetwork: async () => ({ chainId: 2345 }),
    getTransactionReceipt: async () => receipt(event(version)),
  }
  await recoverSubmission(provider as unknown as providers.JsonRpcProvider, record)
  expect(readSubmission('2345', record.txId)?.status).toBe('unverified')
})
