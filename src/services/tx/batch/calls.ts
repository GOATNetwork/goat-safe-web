import { BigNumber, constants, utils } from 'ethers'
import type { SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { GOAT_MAINNET_CHAIN_ID as network } from '@/config/constants'
import { getGoatCanonicalDeployments } from '@/services/contracts/deployments'

export type Call = { to: string; value: string; data: string; operation: 0 }
export const versions = ['1.3.0', '1.4.1', '1.5.0']
export const maxBytes = 128 * 1024
export const fileLimit = 1024 * 1024
export const size = (value: string) =>
  typeof TextEncoder === 'undefined' ? utils.toUtf8Bytes(value).length : new TextEncoder().encode(value).length
export const check = (ok: unknown, message: string) => {
  if (!ok) throw new Error(message)
}
const multi = new utils.Interface(['function multiSend(bytes)'])
const selector = multi.getSighash('multiSend')
const library = new utils.Interface(['function signMessage(bytes)'])
const addresses = versions.map((v) => {
  const { multiSend, multiSendCallOnly, signMessageLib } = getGoatCanonicalDeployments(v)
  return {
    multi: multiSend?.networkAddresses[network]?.toLowerCase(),
    batch: multiSendCallOnly?.networkAddresses[network]?.toLowerCase(),
    message: signMessageLib?.networkAddresses[network]?.toLowerCase(),
  }
})
const reserved = new Set(addresses.flatMap((x) => [x.multi, x.batch, x.message]))
export const integer = (s: unknown, signed = false) => {
  check(
    typeof s === 'string' && (signed ? /^-?(?:\d{1,78}|0x[\da-f]{1,64})$/i : /^(?:\d{1,78}|0x[\da-f]{1,64})$/i).test(s),
    'Use integer strings, in base units',
  )
  const n = BigNumber.from(s)
  check(!n.gt(constants.MaxUint256), 'Amount exceeds uint256')
  return n.toString()
}
export const address = (value: string) => {
  check(typeof value === 'string' && /^0x[\da-fA-F]{40}$/.test(value), 'Expected a 20-byte address')
  return utils.getAddress(value)
}
export const raw = (value: string) => {
  check(typeof value === 'string' && /^0x(?:[\da-fA-F]{2})*$/.test(value), 'Expected hex bytes starting with 0x')
  return value.toLowerCase()
}
export const call = ({ to, value, data, operation }: Omit<Call, 'operation'> & { operation?: unknown }): Call => {
  check(operation === undefined || operation === 0 || operation === '0', 'Only CALL is allowed')
  const target = address(to)
  const bytes = raw(data)
  check(target !== constants.AddressZero, 'Zero address is not allowed')
  check(
    !reserved.has(target.toLowerCase()) && !bytes.startsWith(selector),
    'Nested multiSend or library call is not allowed',
  )
  return { to: target, value: integer(value), data: bytes, operation: 0 }
}
export const checkCalls = (calls: Call[]) => {
  check(calls.length > 0 && calls.length <= 200, 'A batch must contain 1–200 calls')
  const payload = calls.reduce((sum, c) => sum + 85 + utils.hexDataLength(c.data), 0)
  const length = calls.length === 1 ? payload - 85 : 68 + Math.ceil(payload / 32) * 32
  check(length <= maxBytes, 'Calldata exceeds 128 KiB. Split the batch manually.')
  return length
}
export const encodeBatch = (calls: Call[]) => {
  checkCalls(calls)
  const payload = utils.hexConcat(
    calls.map(({ to, value, data, operation }) =>
      utils.solidityPack(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [operation, to, value, utils.hexDataLength(data), data],
      ),
    ),
  )
  return multi.encodeFunctionData('multiSend', [payload])
}
export const decodeMultiSendStrict = (data: string): Call[] => {
  check(utils.hexDataLength(data) <= maxBytes, 'Transaction exceeds 128 KiB')
  const [payload] = multi.decodeFunctionData('multiSend', data)
  check(multi.encodeFunctionData('multiSend', [payload]) === data.toLowerCase(), 'Non-canonical batch encoding')
  const bytes = utils.arrayify(payload)
  const calls: Call[] = []
  for (let pos = 0; pos < bytes.length; ) {
    check(
      calls.length < 200 && bytes.length - pos >= 85 && bytes[pos] === 0,
      'Invalid batch entry #' + (calls.length + 1),
    )
    const to = utils.hexlify(bytes.subarray(pos + 1, pos + 21))
    const value = BigNumber.from(bytes.subarray(pos + 21, pos + 53)).toString()
    const length = BigNumber.from(bytes.subarray(pos + 53, pos + 85))
    pos += 85
    check(length.lte(bytes.length - pos), 'Incomplete batch entry')
    const end = pos + length.toNumber()
    calls.push(call({ to, value, data: utils.hexlify(bytes.subarray(pos, end)) }))
    pos = end
  }
  check(calls.length, 'Empty batch')
  return calls
}

export type Preimage =
  | { type: 'eip191'; encoding: 'utf8' | 'hex' | 'safe-app'; payload: string }
  | {
      type: 'eip712'
      payload: {
        domain: Record<string, unknown>
        types: Record<string, { name: string; type: string }[]>
        primaryType: string
        message: Record<string, unknown>
      }
    }
export const messageDigest = (p: Preimage) => {
  if (p.type === 'eip712') {
    const { domain, types, primaryType, message } = p.payload
    const fields = { ...types }
    delete fields.EIP712Domain
    check(utils._TypedDataEncoder.from(fields).primaryType === primaryType, 'Unexpected primary type')
    return utils._TypedDataEncoder.hash(domain, fields, message)
  }
  check(
    p.type === 'eip191' && typeof p.payload === 'string' && ['safe-app', 'utf8', 'hex'].includes(p.encoding),
    'Invalid message preimage',
  )
  if (p.encoding === 'hex') return utils.hashMessage(utils.arrayify(raw(p.payload)))
  let text = p.payload
  if (p.encoding === 'safe-app' && utils.isHexString(text)) {
    try {
      text = utils.toUtf8String(text)
    } catch {
      /* A non-UTF8 Safe Apps message is hashed as text. */
    }
  }
  return utils.hashMessage(text)
}
export const messageData = (preimage: Preimage) => library.encodeFunctionData('signMessage', [messageDigest(preimage)])
const targets = (version: string) => addresses[versions.indexOf(version.split('+')[0])]
export const isMessage = (tx: SafeTransactionData, version: string) =>
  tx.operation === 1 && tx.to.toLowerCase() === targets(version)?.message

// An empty list denotes a SignMessageLib digest. A batch must contain at least one CALL.
const decodeCalls = (tx: SafeTransactionData, chainId: string, deployment?: (typeof addresses)[number]): Call[] => {
  const data = raw(tx.data)
  check(utils.hexDataLength(data) <= maxBytes, 'Transaction exceeds 128 KiB')
  if (tx.operation === 0) return [call(tx)]
  check(
    chainId === network && tx.operation === 1 && integer(tx.value) === '0' && deployment,
    'Unsupported delegate call',
  )
  const target = address(tx.to).toLowerCase()
  if (target === deployment?.message) {
    const [digest] = library.decodeFunctionData('signMessage', data)
    check(
      utils.isHexString(digest, 32) && library.encodeFunctionData('signMessage', [digest]) === data,
      'Invalid SignMessageLib digest encoding',
    )
    return []
  }
  check(target === deployment?.batch, 'Only MultiSendCallOnly batches are supported')
  return decodeMultiSendStrict(data)
}

// Storage and display only. A consumed nonce allows an older deployment, but
// does not prove execution of this particular proposal or verify message text.
export const reviewStoredCalls = (tx: SafeTransactionData, chainId: string, version: string, safeNonce: number) => {
  if (tx.operation === 1 && tx.nonce < safeNonce) {
    const target = address(tx.to).toLowerCase()
    const deployment = addresses.find((d) => d.batch === target || d.message === target)
    return decodeCalls(tx, chainId, deployment)
  }
  return decodeCalls(tx, chainId, targets(version))
}

export const reviewCalls = (tx: SafeTransactionData, chainId: string, version: string, preimage?: Preimage): Call[] => {
  const calls = decodeCalls(tx, chainId, targets(version))
  if (calls.length) check(!preimage, 'Unexpected message metadata')
  else {
    if (!preimage) throw new Error('Provide the original message to verify this transaction.')
    check(messageData(preimage) === tx.data.toLowerCase(), 'Message does not match the transaction')
  }
  return calls
}
export const sameCalls = (left: Call[], right: Call[]) =>
  left.length === right.length &&
  left.every(
    (c, i) =>
      c.operation === right[i].operation &&
      c.value === right[i].value &&
      c.to.toLowerCase() === right[i].to.toLowerCase() &&
      c.data.toLowerCase() === right[i].data.toLowerCase(),
  )
