import { utils, constants } from 'ethers'
import {
  builderChecksum,
  encodeMethod,
  importBuilder,
  exportBuilder,
  exportDraftCopy,
  fromBuilderRow,
  readJSON,
  type Method,
} from './builder'
import {
  call,
  encodeBatch,
  decodeMultiSendStrict,
  sameCalls,
  checkCalls,
  messageData,
  messageDigest,
  reviewCalls,
} from './calls'
import { BatchDraftStorage, restoreDraft, packDraft } from './draft'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import { builderSample } from './samples'
const to = '0x49d4450977E2c95362C13D3a31a09311E0Ea26A6'
const base = { to, value: '0', data: '0x' }
const row = () => fromBuilderRow(base)
const method = (name: string, type: string, key: string) => ({
  inputs: [{ internalType: type, name: key, type }],
  name,
  payable: false,
})
it('matches the upstream Builder vector and binds order but ignores the display name', () => {
  const file = {
    version: '1.0',
    chainId: '4',
    createdAt: 1646321521061,
    meta: {
      name: 'test batch file',
      txBuilderVersion: '1.4.0',
      checksum: '',
      createdFromSafeAddress: '0xDF8a1Ce35c9a6ACE153B4e0767942f1E2291a1Aa',
      createdFromOwnerAddress: to,
    },
    transactions: [
      {
        to,
        value: '0',
        contractMethod: method('testAddress', 'address', 'paramAddress'),
        contractInputsValues: { paramAddress: to },
      },
      {
        to,
        value: '0',
        contractMethod: method('testBool', 'bool', 'paramBool'),
        contractInputsValues: { paramAddress: '', paramBool: 'false' },
      },
      {
        to,
        value: '2000000000000000000',
        data: '0x42f4579000000000000000000000000049d4450977e2c95362c13d3a31a09311e0ea26a6',
      },
    ],
  }
  const checksum = builderChecksum(file)
  expect(checksum).toBe('0x86c81826dbf7e8a37612153294cc85fdf5c81998dd0a44b86d945502a7eace7c')
  expect(builderChecksum({ ...file, meta: { ...file.meta, name: 'new' } })).toBe(checksum)
  expect(builderChecksum({ ...file, transactions: file.transactions.reverse() })).not.toBe(checksum)
})
it('encodes booleans recursively and enforces byte equality and quoted integers', () => {
  const flag = method('test', 'bool[][]', 'flags')
  const encoded = encodeMethod(flag, { flags: '[["false","TRUE"],[false]]' })
  const iface = new utils.Interface(['function test(bool[][])'])
  expect(encoded).toBe(iface.encodeFunctionData('test', [[[false, true], [false]]]))
  expect(() => encodeMethod(flag, { flags: [[0]] })).toThrow()
  expect(() => encodeMethod(method('test', 'int256', 'i'), { i: 45 })).toThrow()
  const zero = { name: 'VERSION', inputs: [] }
  expect(fromBuilderRow({ ...base, data: null, contractMethod: zero, contractInputsValues: null }).data).toBe(
    utils.id('VERSION()').slice(0, 10),
  )
  expect(() => fromBuilderRow({ ...base, contractMethod: zero })).toThrow('does not match')
  expect(() => fromBuilderRow({ ...base, data: null })).toThrow()
})
it('bounds depth and accepts eight tuple levels', () => {
  let inputs: Method['inputs'] = [{ name: 'x', type: 'uint256' }]
  let args: unknown = constants.MaxUint256.toString()
  for (let i = 0; i < 8; i++) {
    inputs = [{ name: 'x', type: 'tuple', components: inputs }]
    args = [args]
  }
  expect(encodeMethod({ name: 'test', inputs }, { x: args })).toContain('ff'.repeat(32))
  expect(() =>
    encodeMethod({ name: 'test', inputs: [{ name: 'x', type: 'tuple', components: inputs }] }, { x: [args] }),
  ).toThrow('Tuple')
  expect(() => readJSON('['.repeat(33) + ']'.repeat(33))).toThrow('32')
})
it('rejects wrong chains, nested calls, bad operations, zeroes, tails and invalid lengths', () => {
  const exported = exportBuilder([row(), row()], to)
  const other = '0x' + '11'.repeat(20)
  expect(importBuilder(exported, other)).toMatchObject({ different: true, checksum: 'valid' })
  expect(importBuilder(exported.replace('"value":"0"', '"value":"1"'), to).checksum).toBe('mismatch')
  expect(() => importBuilder(exported.replace('2345', '1'), to)).toThrow()
  for (const edit of [
    { to: constants.AddressZero },
    { operation: 1 },
    { data: '0x8d80ff0a' },
    { data: '0x0' },
    { value: '-1' },
    { value: 123 },
    { to: getGoatCanonicalDeployments('1.3.0').multiSend!.networkAddresses['2345'] },
  ]) {
    expect(() => fromBuilderRow({ ...base, ...edit } as typeof base)).toThrow()
  }
  const m = new utils.Interface(['function multiSend(bytes)'])
  for (const inner of ['0x', '0x01' + '00'.repeat(84), '0x00' + to.slice(2) + '00'.repeat(32) + 'ff'.repeat(32)]) {
    expect(() => decodeMultiSendStrict(m.encodeFunctionData('multiSend', [inner]))).toThrow()
  }
  expect(() => decodeMultiSendStrict(encodeBatch([call(base)]) + '00')).toThrow()
  expect(() => checkCalls([])).toThrow()
  expect(() => checkCalls(Array(201).fill(row()))).toThrow()
  expect(() => checkCalls([{ ...row(), data: '0x' + '00'.repeat(131073) }])).toThrow()
})
it('keeps draft versions isolated and does not resurrect or clear a recreated draft', async () => {
  const store = new BatchDraftStorage(to)
  const { saved } = await store.write(undefined, [row(), row()])
  const newer = await store.write(saved, [saved!.calls[0]])
  await expect(store.write(saved, [])).rejects.toThrow('changed')
  await store.write(newer.saved, [])
  const recreated = await store.write(undefined, newer.saved!.calls)
  expect(recreated.saved?.draftId).not.toBe(newer.saved?.draftId)
  await expect(store.write(newer.saved, [])).rejects.toThrow('changed')
  expect(store.read()?.calls).toHaveLength(1)
  const quota = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  try {
    await expect(store.write(recreated.saved, [row()])).rejects.toThrow('QUOTA_EXCEEDED')
  } finally {
    quota.mockRestore()
  }
  expect(store.read()).toEqual(recreated.saved)
  await store.write(recreated.saved, [])
})
it('verifies text, byte and typed message preimages', () => {
  const tx = {
    to: getGoatCanonicalDeployments('1.5.0').signMessageLib!.networkAddresses['2345'],
    value: '0',
    operation: 1,
    baseGas: '0',
    safeTxGas: '0',
    gasPrice: '0',
    refundReceiver: constants.AddressZero,
    gasToken: constants.AddressZero,
    nonce: 0,
  }
  const p = { type: 'eip191', encoding: 'safe-app', payload: '0x6869' } as const
  expect(messageDigest(p)).toBe(utils.hashMessage('hi'))
  expect(messageDigest({ ...p, payload: '0xff' })).toBe(utils.hashMessage('0xff'))
  expect(messageDigest({ ...p, payload: '0xff', encoding: 'hex' })).toBe(utils.hashMessage([255]))
  const data = messageData(p)
  expect(reviewCalls({ ...tx, data }, '2345', '1.5.0', p)).toEqual([])
  expect(() => reviewCalls({ ...tx, data }, '2345', '1.5.0')).toThrow()
  expect(() => reviewCalls({ ...tx, data }, '2345', '1.5.0', { ...p, encoding: 'utf8' })).toThrow()
  const typed = {
    type: 'eip712' as const,
    payload: {
      domain: { chainId: 2345 },
      types: { EIP712Domain: [], Note: [{ name: 'body', type: 'string' }] },
      primaryType: 'Note',
      message: { body: 'test' },
    },
  }
  expect(reviewCalls({ ...tx, data: messageData(typed) }, '2345', '1.5.0', typed)).toEqual([])
})
it.each(['S1', 'S2'] as const)(
  'preserves all 200 calls through Builder, storage and MultiSend for %s',
  (kind) => {
    const text = builderSample(kind)
    const roundTrip = () => {
      const { calls, checksum } = importBuilder(text, to)
      expect(checksum).toBe('valid')
      const data = encodeBatch(calls)
      expect(sameCalls(calls, decodeMultiSendStrict(data))).toBe(true)
      return { calls, data }
    }
    const { calls, data } = roundTrip()
    const packed = JSON.stringify(packDraft(calls).draft)
    expect(packed.length).toBeLessThanOrEqual((kind === 'S1' ? 180 : 512) * 1024)
    expect(sameCalls(restoreDraft(packed).calls, calls)).toBe(true)
    expect(sameCalls(importBuilder(exportBuilder(calls, to), to).calls, calls)).toBe(true)
    if (process.env.BATCH_BENCH) {
      for (let i = 0; i < 3; i++) roundTrip()
      const elapsed = Array.from({ length: 30 }, () => {
        const start = performance.now()
        roundTrip()
        return performance.now() - start
      }).sort((a, b) => a - b)
      console.info({
        kind,
        raw: JSON.stringify(calls).length,
        packed: packed.length,
        bytes: utils.hexDataLength(data),
        p95: elapsed[28],
      })
    }
  },
  120000,
)

it('round trips raw and structured calls downloaded from Safe Transaction Builder 2.1.0', () => {
  const file = {
    version: '1.0',
    chainId: '2345',
    createdAt: 1798297433946,
    meta: {
      name: 'GOAT preview',
      description: '',
      txBuilderVersion: '2.1.0',
      createdFromSafeAddress: '0x4444444444444444444444444444444444444444',
      createdFromOwnerAddress: '',
      checksum: '0x70253a08da07a661148f012f8e3d34efda7d29ef2612c4e3b7edff283deb65c8',
    },
    transactions: [
      {
        to: '0xEdd160fEBBD92E350D4D398fb636302fccd67C7e',
        value: '0',
        data: '0xffa1ad74',
        contractMethod: null,
        contractInputsValues: null,
      },
      {
        to: '0xEdd160fEBBD92E350D4D398fb636302fccd67C7e',
        value: '0',
        data: null,
        contractMethod: {
          name: 'isOwner',
          inputs: [{ name: 'owner', type: 'address', internalType: 'address' }],
          payable: false,
        },
        contractInputsValues: { owner: '0x2222222222222222222222222222222222222222' },
      },
    ],
  }
  const safe = file.meta.createdFromSafeAddress
  const { calls, checksum } = importBuilder(JSON.stringify(file), safe)
  expect(checksum).toBe('valid')
  expect(calls.map((c) => c.data)).toEqual(['0xffa1ad74', '0x2f54bf6e' + '0'.repeat(24) + '22'.repeat(20)])
  const back = importBuilder(exportBuilder(calls, safe), safe)
  expect(back.checksum).toBe('valid')
  expect(sameCalls(calls, back.calls)).toBe(true)
})
it('charges nested JSON budgets even when identical call bytes are reused', () => {
  const row = {
    to,
    value: '0',
    data: null,
    contractMethod: method('set', 'bool[]', 'flags'),
    contractInputsValues: { flags: JSON.stringify(Array(360).fill(true)) },
  }
  expect(() =>
    importBuilder(JSON.stringify({ version: '1.0', chainId: '2345', transactions: Array(200).fill(row) }), to),
  ).toThrow('Too many JSON values')
})
it('retains the ABI dictionary, order and edits through compact draft writes and a fresh read', async () => {
  const { calls } = importBuilder(builderSample('S2'), to)
  const store = new BatchDraftStorage(to)
  const first = await store.write(undefined, calls)
  expect(first.compact).toBe(true)
  const reordered = await store.write(first.saved, [...first.saved!.calls].reverse())
  expect(reordered.saved!.draftDigest).not.toEqual(first.saved!.draftDigest)
  const loaded = new BatchDraftStorage(to).read()!
  expect(loaded.calls.map((c) => c.id)).toEqual(calls.map((c) => c.id).reverse())
  expect(loaded.calls[0].methodFragment).toEqual(calls[199].methodFragment)
  const updated = await store.write(reordered.saved, [row(), ...reordered.saved!.calls.slice(1)])
  expect(new BatchDraftStorage(to).read()!.calls[0].data).toBe('0x')
  await store.write(updated.saved, [])
})

it('preserves verified ABI fields in conflict copies and only exports the raw bytes on mismatch', () => {
  const encoded = fromBuilderRow({
    ...base,
    data: null,
    contractMethod: method('setFlag', 'bool', 'flag'),
    contractInputsValues: { flag: 'false' },
  })
  const copy = exportDraftCopy([encoded], to)
  expect(copy.rawOnly).toBe(false)
  const restored = importBuilder(copy.text, to).calls[0]
  expect(restored).toMatchObject({
    data: encoded.data,
    methodFragment: encoded.methodFragment,
    inputValues: { flag: 'false' },
  })
  const wrong = exportDraftCopy([{ ...encoded, inputValues: { flag: 'true' } }], to)
  expect(wrong.rawOnly).toBe(true)
  expect(importBuilder(wrong.text, to).calls[0]).toMatchObject({ data: encoded.data })
  expect(importBuilder(wrong.text, to).calls[0].methodFragment).toBeUndefined()
})
