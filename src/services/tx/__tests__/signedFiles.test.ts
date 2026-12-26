import type { SafeInfo } from '@safe-global/safe-gateway-typescript-sdk'
import { verifyBackup } from '../backup'
import { verifySignatures } from '../txExecutionAdapter'
import { verifiedDetails } from '../verifiedDetails'
import * as magic from '../txMagicLink'
import { call, encodeBatch, messageData } from '../batch/calls'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'
import { constants, type providers, utils, Wallet } from 'ethers'
import type { SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { generatePreValidatedSignature } from '@safe-global/protocol-kit/dist/src/utils'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { addedTxsSlice, addOrUpdateTx, EternalSafeTransaction, updateApproval } from '@/store/addedTxsSlice'
import { readApproval } from '../approval'
import { mergeSignedFiles, signatureConflicts, parseSignedFile, prepareSignedFile, reviewCalls } from '../signedFiles'
import { prepareExecution, selectExecutionSignatures, simulateExecution } from '../txExecutionAdapter'
import { purgeSmartLinks } from '../smartLinkCache'
import { getMultiSendCallOnlyContractDeployment } from '@/services/contracts/deployments'
import * as web3 from '@/hooks/wallets/web3'
import * as sdk from '../tx-sender/sdk'
import { sendExecution } from '../tx-sender/sendExecution'
import type { OnboardAPI } from '@web3-onboard/core'

const chainId = GOAT_MAINNET_CHAIN_ID
const safeAddress = '0x' + '44'.repeat(20)
const scope = { chainId, safeAddress }
const wallets = [1, 2, 3].map((i) => new Wallet(utils.id('test owner ' + i)))
const owners = wallets.map((w) => w.address.toLowerCase())
const data: SafeTransactionData = {
  to: safeAddress,
  value: '0',
  operation: 0,
  nonce: 3,
  data: '0x',
  safeTxGas: '0',
  baseGas: '0',
  gasToken: constants.AddressZero,
  refundReceiver: constants.AddressZero,
  gasPrice: '0',
}
const hash = utils.id('test Safe transaction')
const tx = (...indices: number[]) =>
  new EternalSafeTransaction(
    data,
    Object.fromEntries(indices.map((i) => [owners[i], utils.joinSignature(wallets[i]._signingKey().signDigest(hash))])),
    1,
  )

const iface = new utils.Interface([
  'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function VERSION() view returns (string)',
  'function isOwner(address) view returns (bool)',
  'function approvedHashes(address,bytes32) view returns (uint256)',
  'function getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256) view returns (bytes32)',
  'function execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes) payable returns (bool)',
  'function encodeTransactionData(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256) view returns (bytes)',
  'function checkNSignatures(bytes32,bytes,bytes,uint256) view',
  'function checkNSignatures(address,bytes32,bytes,uint256) view',
])
const rpc = (approved = 0, nonce = 3, status?: number, executable = true, version = '1.5.0') =>
  ({
    _isProvider: true,
    getNetwork: async () => ({ chainId: Number(chainId) }),
    getBlockNumber: async () => 5,
    getBalance: async () => constants.Zero,
    getCode: async () => '0x',
    getTransactionReceipt: async () => (status === undefined ? null : { status }),
    getTransaction: async () => null,
    getTransactionCount: async () => 5,
    call: jest.fn(async ({ data }) => {
      const fragment = iface.getFunction(data.slice(0, 10))
      const method = fragment.name
      if (method === 'checkNSignatures') return iface.encodeFunctionResult(fragment, [])
      const values: Record<string, unknown> = {
        getOwners: owners,
        getThreshold: 2,
        nonce,
        VERSION: version,
        encodeTransactionData: '0xabcd',
        approvedHashes: approved,
        isOwner: true,
        getTransactionHash: hash,
        execTransaction: executable,
      }
      return iface.encodeFunctionResult(method, [values[method]])
    }),
  } as unknown as providers.JsonRpcProvider)

it.each(['1.3.0', '1.4.1', '1.5.0'])('checks short contract signatures on Safe %s', async (version) => {
  const provider = rpc(0, 3, undefined, true, version)
  const contract = new EternalSafeTransaction(data, { [owners[0]]: '0x1201' }, 1, { [owners[0]]: true })
  const file = await prepareSignedFile(provider, scope, contract)
  const legacy = version !== '1.5.0'
  const method = legacy
    ? 'checkNSignatures(bytes32,bytes,bytes,uint256)'
    : 'checkNSignatures(address,bytes32,bytes,uint256)'
  const args = legacy ? [hash, '0xabcd'] : [constants.AddressZero, hash]
  const encoded = iface.encodeFunctionData(method, [...args, contract.encodedSignatures(), 1])
  expect(provider.call).toHaveBeenCalledWith(expect.objectContaining({ to: safeAddress, data: encoded }), 5)
  expect(parseSignedFile(file.text, scope).tx.encodedSignatures()).toEqual(contract.encodedSignatures())
})

it('keeps an eth_sign signature valid when a parallel file adds an EIP-712 signature', async () => {
  const provider = rpc()
  const signed = await wallets[0].signMessage(utils.arrayify(hash))
  const ethSign = signed.slice(0, -2) + (signed.endsWith('1b') ? '1f' : '20')
  const first = await prepareSignedFile(provider, scope, new EternalSafeTransaction(data, { [owners[0]]: ethSign }, 1))
  const second = await prepareSignedFile(provider, scope, tx(1))
  const merged = await mergeSignedFiles(provider, scope, [first.text, second.text])
  expect(merged.verified.signatures.get(owners[0])?.data).toEqual(ethSign)
  expect(merged.verified.signatures.size).toBe(2)
  const other = JSON.parse(second.text)
  other.safeTx.nonce = '4'
  await expect(mergeSignedFiles(provider, scope, [first.text, JSON.stringify(other)])).rejects.toThrow(
    'same Safe transaction',
  )
  const conflict = await prepareSignedFile(provider, scope, tx(0))
  await expect(mergeSignedFiles(provider, scope, [first.text, conflict.text])).rejects.toThrow('Conflicting signatures')
  const [item] = signatureConflicts([first.verified, conflict.verified])
  const choice = { [item.owner]: Array.from(item.options.keys())[0] }
  const selected = await mergeSignedFiles(provider, scope, [conflict.text, second.text, first.text], undefined, choice)
  expect(selected.verified.signatures.get(owners[0])?.data).toBe(ethSign)
  expect(selected.verified.signatures.size).toBe(2)
  const local = await mergeSignedFiles(provider, scope, [first.text, second.text], tx(0), choice)
  expect(local.verified.signatures.get(owners[0])?.data).toBe(tx(0).signatures.get(owners[0])?.data)
  await expect(
    mergeSignedFiles(provider, scope, [conflict.text, first.text], undefined, { [item.owner]: 'missing' }),
  ).rejects.toThrow('Conflicting signatures')
})

it('broadcasts only the reviewed and successfully simulated request', async () => {
  const provider = rpc()
  const connected = jest.spyOn(web3, 'getWeb3ReadOnly').mockReturnValue(provider)
  const sendTransaction = jest.fn().mockResolvedValue({ hash })
  const signer = jest.spyOn(sdk, 'getAssertedChainSigner').mockResolvedValue({
    getAddress: async () => owners[0],
    getChainId: async () => Number(chainId),
    sendTransaction,
    connectUnchecked: () => ({ sendTransaction }),
  } as unknown as providers.JsonRpcSigner)
  try {
    const input = tx(0, 1, 2)
    const reviewed = await prepareExecution(provider, scope, input, owners[0])
    const submit = () => sendExecution(input, {}, {} as OnboardAPI, scope, reviewed)
    connected.mockReturnValueOnce(rpc(0, 3, undefined, false))
    await expect(submit()).rejects.toThrow('simulation failed')
    connected.mockReturnValueOnce(rpc(1))
    await expect(submit()).rejects.toThrow('Safe state changed')
    expect(sendTransaction).not.toHaveBeenCalled()
    await expect(submit()).resolves.toMatchObject({ hash })
    expect(provider.call).toHaveBeenLastCalledWith({ ...reviewed.request, gasLimit: undefined })
    expect(sendTransaction).toHaveBeenCalledTimes(1)
    expect(sendTransaction).toHaveBeenCalledWith(reviewed.request)
  } finally {
    signer.mockRestore()
    connected.mockRestore()
  }
})

it('verifies parallel files, merges duplicates and keeps every signature on export', async () => {
  const provider = rpc()
  const a = await prepareSignedFile(provider, scope, tx(0, 1))
  const b = await prepareSignedFile(provider, scope, tx(0, 2))
  expect(a.name).not.toEqual(b.name)
  const merged = await mergeSignedFiles(provider, scope, [b.text, a.text, b.text])
  expect(merged.verified.signatures.size).toBe(3)
  expect(merged.text).toBe((await mergeSignedFiles(provider, scope, [a.text, b.text])).text)
  const execution = await prepareExecution(provider, scope, merged.verified, owners[2])
  expect(execution.signers).toEqual([...owners].sort().slice(0, 2))
  expect(parseSignedFile(merged.text, scope).tx.signatures.size).toBe(3)
  await expect(prepareExecution(rpc(0, 4), scope, merged.verified, owners[2])).rejects.toThrow('nonce')
  jest.spyOn(provider, 'call').mockResolvedValueOnce(constants.HashZero)
  await expect(simulateExecution(provider, execution)).resolves.toBe(false)
})

it('rejects wrong Safe, corrupt signature, changed hash and unconfirmed approvals', async () => {
  const provider = rpc()
  const { text } = await prepareSignedFile(provider, scope, tx(1))
  expect(() => parseSignedFile(text, { ...scope, safeAddress: owners[0] })).toThrow('Wrong network or Safe')
  const fake = JSON.parse(text)
  fake.signatures[0].signer = owners[2]
  await expect(mergeSignedFiles(provider, scope, [JSON.stringify(fake)])).rejects.toThrow('Invalid owner')
  await expect(mergeSignedFiles(provider, scope, [text.replace(hash, constants.HashZero)])).rejects.toThrow('hash')
  const approval = tx()
  approval.addSignature(generatePreValidatedSignature(owners[0]))
  await expect(prepareSignedFile(provider, scope, approval)).rejects.toThrow('approval')
})

it('never adds a second vote for the executor, never persists a temporary vote and packs the correct dynamic offset', () => {
  const first = tx(0)
  expect(() => selectExecutionSignatures(first, owners, 2, owners[0])).toThrow('Not enough')
  expect(() => selectExecutionSignatures(first, owners, 2, safeAddress)).toThrow('Not enough')
  expect(selectExecutionSignatures(first, owners, 2, owners[1]).signers).toHaveLength(2)
  expect(first.signatures.size).toBe(1)
  const short = '0x1201'
  const dynamic = new EternalSafeTransaction(data, { [owners[0]]: short }, 1, { [owners[0]]: true })
  const { packed, signers } = selectExecutionSignatures(dynamic, owners, 2, owners[1])
  const pos = signers.indexOf(owners[0]) * 65
  expect(utils.hexDataSlice(packed, pos + 32, pos + 64)).toBe(utils.hexZeroPad('0x82', 32))
  expect(utils.hexDataSlice(packed, 162)).toBe(short)
})

it('accepts only a canonical call-only batch and rejects a truncated entry', () => {
  const iface = new utils.Interface(['function multiSend(bytes)'])
  const to = getMultiSendCallOnlyContractDeployment(chainId, '1.5.0')!.networkAddresses[chainId]
  const entry = utils.solidityPack(['uint8', 'address', 'uint256', 'uint256'], [0, safeAddress, 7, 0])
  const batch = {
    ...data,
    to,
    operation: 1,
    data: iface.encodeFunctionData('multiSend', [utils.hexConcat([entry, entry])]),
  }
  expect(reviewCalls(batch, chainId, '1.5.0')).toHaveLength(2)
  expect(() =>
    reviewCalls({ ...batch, data: iface.encodeFunctionData('multiSend', [entry + '00']) }, chainId, '1.5.0'),
  ).toThrow()
})

it('resumes a pending approval without counting it until confirmed, ignores stale callbacks', () => {
  const initial = addedTxsSlice.reducer(undefined, addOrUpdateTx({ ...scope, tx: tx(), txKey: hash }))
  const pending = { ...scope, txKey: hash, approval: { owner: owners[0], txHash: hash } }
  const saved = addedTxsSlice.reducer(initial, updateApproval({ ...pending, submitted: true, status: 'pending' }))
  const restored = JSON.parse(JSON.stringify(saved))
  expect(restored[chainId][safeAddress][hash].signatures).toEqual({})
  const stale = addedTxsSlice.reducer(
    restored,
    updateApproval({ ...pending, approval: { ...pending.approval, txHash: constants.HashZero }, status: 'confirmed' }),
  )
  expect(stale).toEqual(restored)
  const confirmed = addedTxsSlice.reducer(restored, updateApproval({ ...pending, status: 'confirmed' }))
  expect(confirmed[chainId][safeAddress][hash].signatures[owners[0]]).toEqual(
    generatePreValidatedSignature(owners[0]).data,
  )
})

it('handles pending, reverted, cancelled/replaced and repriced approvals', async () => {
  const pending = { owner: owners[0], txHash: hash }
  const status = async (provider: providers.JsonRpcProvider, tracking = {}) =>
    (await readApproval(provider, chainId, safeAddress, hash, { ...pending, ...tracking })).status
  expect(await status(rpc())).toBe('pending')
  expect(await status(rpc(0, 3, 0))).toBe('reverted')
  expect(await status(rpc(0, 3, 1))).toBe('not-approved')
  expect(await status(rpc(), { sender: owners[1], nonce: 4 })).toBe('replaced')
  expect(await status(rpc(1), { sender: owners[1], nonce: 4 })).toBe('confirmed')
})

it('deletes only legacy Smart Link entries for the local site', async () => {
  const requests = [
    'https://example.org/?tx=signed',
    'https://example.org/other',
    'https://elsewhere.org/?tx=test',
  ].map((url) => ({ url }))
  const cache = { keys: async () => requests, delete: jest.fn() }
  await purgeSmartLinks(
    { has: async () => true, open: async () => cache } as unknown as CacheStorage,
    'https://example.org',
  )
  expect(cache.delete).toHaveBeenCalledTimes(1)
  expect(cache.delete).toHaveBeenCalledWith(requests[0], { ignoreVary: true })
})

describe('backup compatibility after a Safe upgrade', () => {
  const calls = ['1', '2'].map((value) => call({ to: owners[1], value, data: '0x' }))
  const original = { type: 'eip191', encoding: 'utf8', payload: 'test message' } as const
  const signatures = { [owners[0]]: utils.joinSignature(wallets[0]._signingKey().signDigest(hash)) }
  const safe = {
    chainId,
    version: '1.5.0',
    threshold: 2,
    nonce: 4,
    owners: owners.map((value) => ({ value })),
  } as SafeInfo
  const proposal = (version: string, kind: 'batch' | 'message'): SafeTransactionData => {
    const d = getGoatCanonicalDeployments(version)
    const to = (kind === 'batch' ? d.multiSendCallOnly! : d.signMessageLib!).networkAddresses[chainId]
    return { ...data, operation: 1, to, data: kind === 'batch' ? encodeBatch(calls) : messageData(original) }
  }
  const restore = async (data: SafeTransactionData, key = hash) => {
    const source = { [chainId]: { [safeAddress]: { [key]: { data, signatures, timestamp: 1 } } } }
    const result = await verifyBackup(rpc(0, safe.nonce), source, {})
    return result[chainId][safeAddress][key]
  }
  afterEach(() => jest.restoreAllMocks())

  it.each([
    ['1.3.0', 'batch'],
    ['1.3.0', 'message'],
    ['1.4.1', 'batch'],
    ['1.4.1', 'message'],
  ] as const)('restores a past %s %s without inferring execution or allowing reuse', async (version, kind) => {
    jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
    const past = proposal(version, kind)
    const record = await restore(past)
    expect(record).toMatchObject({ data: past, signatures, timestamp: 1 })
    const restored = EternalSafeTransaction.fromRecord(record)
    const details = await verifiedDetails(safeAddress, restored, safe, hash)
    expect(details.executedAt).toBeUndefined()
    expect(details.txHash).toBeUndefined()
    if (kind === 'batch') expect(details.batchCalls).toEqual(calls)
    else expect(details.isMessageTx).toBe(true)
    const provider = rpc(0, safe.nonce)
    await expect(prepareSignedFile(provider, scope, restored)).rejects.toThrow('Safe nonce already used')
    await expect(prepareExecution(provider, scope, restored, owners[1])).rejects.toThrow('Safe nonce changed')
  })

  it.each(['batch', 'message'] as const)(
    'requires the current %s target for pending and future nonces',
    async (kind) => {
      for (const nonce of [safe.nonce, safe.nonce + 1]) {
        await expect(restore({ ...proposal('1.4.1', kind), nonce })).rejects.toThrow()
        const live = { ...proposal('1.5.0', kind), nonce }
        await expect(restore(live)).resolves.toMatchObject({ data: live, signatures })
      }
    },
  )

  it('keeps hash, target, value and canonical encoding checks for past records', async () => {
    const batch = proposal('1.4.1', 'batch')
    const message = proposal('1.4.1', 'message')
    const multi = getGoatCanonicalDeployments('1.4.1').multiSend!.networkAddresses[chainId]
    await expect(restore(batch, utils.id('wrong key'))).rejects.toThrow('Wrong transaction hash')
    for (const invalid of [
      { ...batch, to: multi },
      { ...batch, to: owners[1] },
      { ...batch, value: '1' },
      { ...batch, data: batch.data + '00' },
      { ...message, value: '1' },
      { ...message, data: batch.data },
      { ...message, data: message.data + '00' },
      {
        ...message,
        data: new utils.Interface(['function signMessage(bytes)']).encodeFunctionData('signMessage', ['0xab']),
      },
    ]) {
      await expect(restore(invalid)).rejects.toThrow()
    }
  })

  it('keeps unrecognized historical data visible without marking it as a trusted batch or message', async () => {
    jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
    const unknown = { ...proposal('1.4.1', 'batch'), to: owners[1] }
    const details = await verifiedDetails(safeAddress, new EternalSafeTransaction(unknown, {}, 1), safe, hash)
    expect(details.txData).toMatchObject({ hexData: unknown.data, trustedDelegateCallTarget: false })
    expect(details.batchCalls).toBeUndefined()
    expect(details.isMessageTx).toBeUndefined()
  })
})

describe('independent owner verification', () => {
  const sign = (wallet: Wallet) => utils.joinSignature(wallet._signingKey().signDigest(hash))
  const old = new Wallet(utils.id('former owner'))
  const signatures = { [owners[0]]: sign(wallets[0]), [old.address.toLowerCase()]: sign(old) }
  const stored = new EternalSafeTransaction(data, signatures, 1)
  const safe = { chainId, threshold: 2, nonce: 3, owners: owners.map((value) => ({ value })) } as SafeInfo
  afterEach(() => jest.restoreAllMocks())

  it('keeps a current vote after an owner rotation across queue, export, merge and backup', async () => {
    const provider = rpc()
    jest.spyOn(web3, 'getWeb3ReadOnly').mockReturnValue(provider)
    jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
    const details = await verifiedDetails(safeAddress, stored, safe, hash)
    expect(details.detailedExecutionInfo.confirmations).toHaveLength(1)
    expect(details.signatureIssues).toEqual([
      expect.objectContaining({ reason: 'not_owner', owner: old.address.toLowerCase() }),
    ])
    const snapshot = await prepareSignedFile(provider, scope, stored)
    expect(snapshot.text).not.toContain(old.address.toLowerCase())
    expect(snapshot.verified.signatures.size).toBe(1)
    const next = await prepareSignedFile(provider, scope, tx(2))
    const merged = await mergeSignedFiles(provider, scope, [next.text], stored)
    expect(merged.verified.signatures.size).toBe(2)
    const current = await verifyBackup(
      provider,
      { [chainId]: { [safeAddress]: { [hash]: { data, signatures, timestamp: 1 } } } },
      {},
    )
    const record = current[chainId][safeAddress][hash]
    expect(Object.keys(record.signatures)).toEqual([owners[0]])
    expect(record.isolated?.[0]).toMatchObject({ reason: 'not_owner', data: sign(old) })
    expect((await prepareExecution(provider, scope, merged.verified, owners[1])).signers).toHaveLength(2)
    const bad = JSON.parse(next.text)
    bad.signatures.push({ signer: old.address, signatureType: 'eip712', data: sign(old) })
    await expect(mergeSignedFiles(provider, scope, [JSON.stringify(bad)], stored)).rejects.toThrow('Unknown')
    await expect(prepareSignedFile(provider, scope, stored, undefined, 'strict')).rejects.toThrow('Unknown')
  })
  it('only verified local signatures have priority over fresh files, including after persistence', async () => {
    const provider = rpc()
    const bad = generatePreValidatedSignature(owners[1]).data
    const previous = new EternalSafeTransaction(data, { [owners[0]]: sign(wallets[0]), [owners[1]]: bad }, 1)
    const fresh = await prepareSignedFile(provider, scope, tx(1))
    const preview = await mergeSignedFiles(provider, scope, [fresh.text], previous)
    expect(preview.verified.signatures.size).toBe(2)
    const before = addedTxsSlice.reducer(undefined, addOrUpdateTx({ ...scope, txKey: hash, tx: previous }))
    const after = addedTxsSlice.reducer(
      before,
      addOrUpdateTx({ ...scope, txKey: hash, tx: preview.verified, checkedIssues: preview.localIssues }),
    )
    const record = after[chainId][safeAddress][hash]
    expect(record.signatures[owners[1]]).toBe(sign(wallets[1]))
    expect(record.isolated?.map((i) => i.data)).toContain(bad)
    const restored = await verifySignatures(provider, scope, EternalSafeTransaction.fromRecord(record))
    expect(restored.storedOwners).toHaveLength(2)
    expect(restored.quarantined).toEqual([])
  })
  it('does not promote a legacy 65-byte contract signature based on the final byte', async () => {
    const p = rpc()
    // The owner contract accepts a 65-byte payload signed by a different account.
    const legacy = new EternalSafeTransaction(data, { [owners[0]]: sign(wallets[1]) }, 1)
    const saved = addedTxsSlice.reducer(undefined, addOrUpdateTx({ ...scope, txKey: hash, tx: legacy }))[chainId][
      safeAddress
    ][hash]
    expect(saved.signatureTypes?.[owners[0]]).toBeUndefined()
    jest.spyOn(p, 'getCode').mockResolvedValue('0x6060')
    const restored = await verifySignatures(p, scope, EternalSafeTransaction.fromRecord(saved))
    expect(restored.verified.declaredTypes[owners[0]]).toBe('eip1271')
  })
  it('isolates a failed approval lookup and counts a later confirmed approval in the exported snapshot', async () => {
    const p = rpc()
    const original = p.call
    let available = false
    p.call = jest.fn(async (request) => {
      const q = (await request.data) as string
      if (
        iface.getFunction(q.slice(0, 10)).name === 'approvedHashes' &&
        iface.decodeFunctionData('approvedHashes', q)[0].toLowerCase() === owners[2]
      ) {
        if (!available) throw new Error('RPC unavailable')
        return iface.encodeFunctionResult('approvedHashes', [1])
      }
      return original(request)
    })
    const before = await prepareSignedFile(p, scope, tx(0))
    expect(before.verified.signatures.size).toBe(1)
    expect(before.quarantined[0]).toMatchObject({ owner: owners[2], reason: 'pending_rpc' })
    available = true
    const after = await prepareSignedFile(p, scope, tx(0))
    expect(after.verified.signatures.size).toBe(2)
    expect(after.name).toContain('2of2')
  })
  it('retains validated child calls in the queue and single transaction view', async () => {
    jest.spyOn(web3, 'getWeb3ReadOnly').mockReturnValue(rpc())
    jest.spyOn(magic, 'transactionKey').mockResolvedValue(hash)
    const calls = ['1', '2'].map((value) => call({ to: owners[1], value, data: '0x' }))
    const to = getGoatCanonicalDeployments('1.5.0').multiSendCallOnly!.networkAddresses[chainId]
    const outer = { ...data, to, operation: 1, data: encodeBatch(calls) }
    const batch = new EternalSafeTransaction(outer, { [owners[0]]: sign(wallets[0]) }, 1)
    const details = await verifiedDetails(safeAddress, batch, safe, hash)
    expect(details.batchCalls).toEqual(calls)
    expect(details.txData?.trustedDelegateCallTarget).toBe(true)
    const wrong = new EternalSafeTransaction({ ...outer, to: owners[1] }, {}, 1)
    const blocked = await verifiedDetails(safeAddress, wrong, safe, hash)
    expect(blocked.verificationError).toBeDefined()
    expect(blocked.batchCalls).toBeUndefined()
  })
})
