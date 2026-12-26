import { BigNumber, constants, type providers, utils } from 'ethers'
import type { SafeSignature, SafeTransaction, SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { GoatSafeSignature } from './safeSignature'
import { verifySignatures, signatureType, type SafeScope } from './txExecutionAdapter'
import { readMessage } from './batch/messages'
import { readJSON } from './batch/builder'
import { reviewCalls, type Preimage } from './batch/calls'
export { reviewCalls } from './batch/calls'

export const FILE_LIMIT = 1024 * 1024
const format = 'goat-safe-signed-tx'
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

export const parseSignedFile = (text: string, scope: SafeScope) => {
  check(new Blob([text]).size <= FILE_LIMIT, 'File exceeds 1 MiB')
  const file = readJSON(text) as ReturnType<typeof JSON.parse>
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
  const preimage = file.auxiliary?.signMessagePreimage as Preimage | undefined
  const calls = reviewCalls(data, scope.chainId, file.safeVersion, preimage)
  return { tx, hash: hex(file.safeTxHash), version: file.safeVersion as string, preimage, calls }
}

export const prepareSignedFile = async (
  provider: providers.Provider,
  scope: SafeScope,
  tx: SafeTransaction,
  original?: Preimage,
) => {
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
  const preimage = original ?? readMessage(scope, hash)
  const calls = reviewCalls(d, scope.chainId, version, preimage)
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
    ...(preimage ? { auxiliary: { signMessagePreimage: preimage } } : {}),
    safeTxHash: hash,
    signatures,
  })
  check(new Blob([text]).size <= FILE_LIMIT, 'Signed file exceeds 1 MiB')
  const digest = utils.id(text).slice(2, 10)
  const name = `goat-${scope.chainId}-${scope.safeAddress.slice(0, 8)}-n${d.nonce}-${hash.slice(2, 10)}-${
    signatures.length
  }of${threshold}-${digest}.signed.json`
  return { text, name, verified, hash, threshold, calls, version, nonce, preimage, scope }
}

const signatureId = (sig: SafeSignature) => signatureType(sig) + '-' + utils.keccak256(sig.data)

// Only plan choices for files which have passed their own verification. Bind a
// choice to signature bytes so adding/removing files cannot retarget a choice.
export function signatureConflicts(sources: SafeTransaction[], local?: SafeTransaction) {
  const byOwner = new Map<string, Map<string, number[]>>()
  sources.forEach((tx, i) => {
    for (const [owner, sig] of tx.signatures) {
      const options = byOwner.get(owner) ?? new Map<string, number[]>()
      const key = signatureId(sig)
      options.set(key, [...(options.get(key) ?? []), i])
      byOwner.set(owner, options)
    }
  })
  return Array.from(byOwner, ([owner, options]) => {
    const saved = local?.signatures.get(owner)
    const keep = saved ? signatureId(saved) : undefined
    return { owner, options, keep }
  }).filter(({ options, keep }) => options.size > 1 || (!!keep && !options.has(keep)))
}

export const mergeSignedFiles = async (
  provider: providers.Provider,
  scope: SafeScope,
  texts: string[],
  local?: SafeTransaction,
  choices?: Record<string, string>,
) => {
  const [first, ...others] = texts.map((text) => parseSignedFile(text, scope))
  check(!!first, 'Select a signed file')
  const sources = [first, ...others].map((f) => f.tx)
  for (const next of others) {
    check(
      next.hash === first.hash &&
        next.version === first.version &&
        JSON.stringify(next.tx.data) === JSON.stringify(first.tx.data),
      'Choose files for the same Safe transaction',
    )
  }
  const selected = new Map<string, string>()
  for (const { owner, options, keep } of signatureConflicts(sources, local)) {
    const choice = keep ?? choices?.[owner]
    if (!choice || (!keep && !options.has(choice))) throw new Error('Conflicting signatures for ' + owner)
    selected.set(owner, choice)
  }
  const merged = new EternalSafeTransaction(first.tx.data, {}, Date.now())
  if (local) {
    const state = await verifySignatures(provider, scope, local)
    check(state.hash.toLowerCase() === first.hash, 'Local queue hash differs')
    // Retain only the verified entries already present locally. Chain approvals
    // are re-read by prepareSignedFile after choosing the file contributions.
    for (const owner of local.signatures.keys()) merged.addSignature(state.verified.signatures.get(owner)!)
  }
  for (const source of sources) {
    for (const [signer, sig] of source.signatures) {
      if (merged.signatures.has(signer)) continue
      if (!selected.has(signer) || selected.get(signer) === signatureId(sig)) merged.addSignature(sig)
    }
  }
  const result = await prepareSignedFile(provider, scope, merged, first.preimage)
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
