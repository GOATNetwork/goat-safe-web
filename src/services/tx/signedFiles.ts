import { BigNumber, constants, type providers, utils } from 'ethers'
import type { SafeTransaction, SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { GoatSafeSignature } from './safeSignature'
import { verifySignatures, signatureType, type SafeScope } from './txExecutionAdapter'
import { getMultiSendCallOnlyContractDeployment } from '@/services/contracts/deployments'

export const FILE_LIMIT = 1024 * 1024
const format = 'goat-safe-signed-tx'
const multiSend = new utils.Interface(['function multiSend(bytes transactions)'])
const selector = multiSend.getSighash('multiSend')

const check = (ok: boolean, message = 'Invalid signed transaction file') => {
  if (!ok) throw new Error(message)
}
const decimal = (value: unknown) => {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9]\d{0,77})$/.test(value) ||
    BigNumber.from(value).gt(constants.MaxUint256)
  ) {
    throw new Error('Invalid transaction amount or nonce')
  }
  return value
}
const hex = (value: unknown) => {
  if (typeof value !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(value)) throw new Error('Invalid data')
  return value.toLowerCase()
}
const address = (value: string) => {
  check(typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value))
  return utils.getAddress(value)
}

export const reviewCalls = (tx: SafeTransactionData, chainId: string, version: string) => {
  const data = hex(tx.data)
  check(utils.hexDataLength(data) <= 128 * 1024, 'Transaction too large')
  const call = (to: string, value: string, bytes: string) => {
    check(to !== constants.AddressZero && !bytes.startsWith(selector), 'Zero address or nested multiSend')
    return { to, value, data: bytes }
  }
  if (tx.operation === 0) return [call(tx.to, tx.value, data)]
  const target = getMultiSendCallOnlyContractDeployment(chainId, version)?.networkAddresses[chainId]
  check(
    tx.operation === 1 && !!target && target.toLowerCase() === tx.to.toLowerCase() && tx.value === '0',
    'Only CALL and MultiSendCallOnly batches are supported',
  )
  const [payload] = multiSend.decodeFunctionData('multiSend', data)
  check(multiSend.encodeFunctionData('multiSend', [payload]) === data, 'Invalid batch encoding')
  const bytes = utils.arrayify(payload)
  const calls = []
  for (let pos = 0; pos < bytes.length; ) {
    check(calls.length < 200 && bytes.length - pos >= 85 && bytes[pos] === 0, 'Invalid batch entry')
    const to = utils.getAddress(utils.hexlify(bytes.subarray(pos + 1, pos + 21)))
    const value = BigNumber.from(bytes.subarray(pos + 21, pos + 53)).toString()
    const length = BigNumber.from(bytes.subarray(pos + 53, pos + 85)).toNumber()
    pos += 85
    check(length <= bytes.length - pos, 'Incomplete batch entry')
    calls.push(call(to, value, utils.hexlify(bytes.subarray(pos, pos + length))))
    pos += length
  }
  check(calls.length > 0, 'Empty batch')
  return calls
}

export const parseSignedFile = (text: string, scope: SafeScope) => {
  check(new Blob([text]).size <= FILE_LIMIT, 'File exceeds 1 MiB')
  const file = JSON.parse(text)
  check(file?.format === format && file.version === '1', 'Choose a GOAT Safe signed file, not a backup or draft')
  check(
    file.chainId === GOAT_MAINNET_CHAIN_ID &&
      scope.chainId === file.chainId &&
      address(file.safeAddress) === address(scope.safeAddress),
    'Wrong network or Safe',
  )
  check(utils.isHexString(file.safeTxHash, 32))
  check(typeof file.safeVersion === 'string', 'Invalid Safe version')
  const d = file.safeTx
  check(d?.operation === '0' || d?.operation === '1')
  const data: SafeTransactionData = {
    to: address(d.to),
    value: decimal(d.value),
    data: hex(d.data),
    operation: d.operation === '0' ? 0 : 1,
    gasToken: address(d.gasToken),
    refundReceiver: address(d.refundReceiver),
    safeTxGas: decimal(d.safeTxGas),
    baseGas: decimal(d.baseGas),
    gasPrice: decimal(d.gasPrice),
    nonce: BigNumber.from(decimal(d.nonce)).toNumber(),
  }
  const tx = new EternalSafeTransaction(data, {}, Date.now())
  check(Array.isArray(file.signatures) && file.signatures.length > 0)
  for (const item of file.signatures) {
    const signer = address(item.signer).toLowerCase()
    const sig = new GoatSafeSignature(signer, hex(item.data), item.signatureType === 'eip1271')
    check(!tx.signatures.has(signer) && signatureType(sig) === item.signatureType, 'Duplicate or mistyped signature')
    tx.addSignature(sig)
  }
  return { tx, hash: hex(file.safeTxHash), version: file.safeVersion as string }
}

export const prepareSignedFile = async (provider: providers.Provider, scope: SafeScope, tx: SafeTransaction) => {
  const { verified, hash, version, threshold, nonce } = await verifySignatures(provider, scope, tx)
  const d = {
    ...verified.data,
    value: BigNumber.from(verified.data.value).toString(),
    safeTxGas: BigNumber.from(verified.data.safeTxGas).toString(),
    baseGas: BigNumber.from(verified.data.baseGas).toString(),
    gasPrice: BigNumber.from(verified.data.gasPrice).toString(),
  }
  check(scope.chainId === GOAT_MAINNET_CHAIN_ID && ['1.3.0', '1.4.1', '1.5.0'].includes(version))
  check(nonce <= d.nonce, 'Safe nonce already used')
  check(verified.signatures.size > 0, 'No verified signatures')
  const calls = reviewCalls(d, scope.chainId, version)
  const signatures = Array.from(verified.signatures.keys())
    .sort()
    .map((signer) => {
      const sig = verified.signatures.get(signer)!
      return { signer, signatureType: signatureType(sig), data: sig.data }
    })
  const text = JSON.stringify({
    format,
    version: '1',
    chainId: scope.chainId,
    safeAddress: address(scope.safeAddress),
    safeVersion: version,
    safeTx: {
      to: d.to,
      data: d.data,
      value: d.value,
      operation: String(d.operation),
      safeTxGas: d.safeTxGas,
      baseGas: d.baseGas,
      gasPrice: d.gasPrice,
      gasToken: d.gasToken,
      refundReceiver: d.refundReceiver,
      nonce: String(d.nonce),
    },
    safeTxHash: hash,
    signatures,
  })
  check(new Blob([text]).size <= FILE_LIMIT, 'Signed file exceeds 1 MiB')
  const digest = utils.id(text).slice(2, 10)
  const name = `goat-${scope.chainId}-${scope.safeAddress.slice(0, 8)}-n${d.nonce}-${hash.slice(2, 10)}-${
    signatures.length
  }of${threshold}-${digest}.signed.json`
  return { text, name, verified, hash, threshold, calls, version, nonce }
}

export const mergeSignedFiles = async (
  provider: providers.Provider,
  scope: SafeScope,
  texts: string[],
  local?: SafeTransaction,
) => {
  const [first, ...others] = texts.map((text) => parseSignedFile(text, scope))
  check(!!first, 'Select a signed file')
  const merge = (tx: SafeTransaction) => {
    for (const [signer, sig] of tx.signatures) {
      const prev = first.tx.signatures.get(signer)
      check(
        !prev || (prev.data.toLowerCase() === sig.data.toLowerCase() && signatureType(prev) === signatureType(sig)),
        'Conflicting signatures for ' + signer,
      )
      first.tx.addSignature(sig)
    }
  }
  for (const next of others) {
    check(
      next.hash === first.hash &&
        next.version === first.version &&
        JSON.stringify(next.tx.data) === JSON.stringify(first.tx.data),
      'Choose files for the same Safe transaction',
    )
    merge(next.tx)
  }
  if (local) merge(local)
  const result = await prepareSignedFile(provider, scope, first.tx)
  check(
    result.hash.toLowerCase() === first.hash && result.version === first.version,
    'Wrong Safe version or transaction hash',
  )
  return result
}

export const canShareFile = (file: File): boolean => {
  try {
    return (
      window.isSecureContext &&
      typeof navigator.share === 'function' &&
      navigator.canShare?.({ files: [file] }) === true
    )
  } catch {
    return false
  }
}
