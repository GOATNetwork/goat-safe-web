import type { DraftVersion } from './batch/draft'
import type { BigNumber } from 'ethers'
import { Contract, constants, type providers, utils } from 'ethers'
import type { SafeSignature, SafeTransaction, SafeTransactionData } from '@safe-global/safe-core-sdk-types'
import { generatePreValidatedSignature } from '@safe-global/protocol-kit/dist/src/utils'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import { eoaType, GoatSafeSignature, isContractSignatureData } from './safeSignature'

const fields = 'address,uint256,bytes,uint8,uint256,uint256,uint256,address,address'
const safeABI = [
  'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function VERSION() view returns (string)',
  'function approvedHashes(address,bytes32) view returns (uint256)',
  `function getTransactionHash(${fields},uint256) view returns (bytes32)`,
  `function encodeTransactionData(${fields},uint256) view returns (bytes)`,
  'function checkNSignatures(bytes32,bytes,bytes,uint256) view',
  'function checkNSignatures(address,bytes32,bytes,uint256) view',
  `function execTransaction(${fields},bytes) payable returns (bool)`,
]
const args = (tx: SafeTransactionData) => [
  tx.to,
  tx.value,
  tx.data,
  tx.operation,
  tx.safeTxGas,
  tx.baseGas,
  tx.gasPrice,
  tx.gasToken,
  tx.refundReceiver,
]

export const isDynamic = (sig: SafeSignature) =>
  isContractSignatureData(sig.data, (sig as GoatSafeSignature).isContractSignature)

export const signatureType = (sig: SafeSignature) => {
  if (isDynamic(sig)) return 'eip1271'
  if (!utils.isHexString(sig.data, 65)) throw new Error('Invalid signature length')
  switch (sig.data.slice(-2).toLowerCase()) {
    case '1b':
    case '1c':
      return 'eip712'
    case '1f':
    case '20':
      return 'eth_sign'
    case '01':
      return 'approved_hash'
    default:
      throw new Error('Unsupported signature type')
  }
}

export type SafeScope = { chainId: string; safeAddress: string }

export type SignatureIssue = {
  owner: string
  reason: 'invalid' | 'not_owner' | 'pending_rpc' | 'conflict'
  message: string
}

export const verifySignatures = async (
  provider: providers.Provider,
  scope: SafeScope,
  tx: SafeTransaction,
  mode: 'isolate' | 'strict' = 'isolate',
) => {
  const { chainId, safeAddress } = scope
  if (String((await provider.getNetwork()).chainId) !== chainId) throw new Error('Wrong RPC network')
  const safe = new Contract(safeAddress, safeABI, provider)
  const blockTag = await provider.getBlockNumber()
  const read = { blockTag }
  const data = { ...tx.data }
  const [hash, version, rawOwners, thresholdBN, nonce] = await Promise.all([
    safe.getTransactionHash(...args(data), data.nonce, read) as Promise<string>,
    safe.VERSION(read) as Promise<string>,
    safe.getOwners(read) as Promise<string[]>,
    safe.getThreshold(read) as Promise<BigNumber>,
    safe.nonce(read) as Promise<BigNumber>,
  ])
  const owners = rawOwners.map((addr) => addr.toLowerCase()).sort()
  const threshold = thresholdBN.toNumber()
  if (!threshold || threshold > owners.length) throw new Error('Invalid Safe threshold')
  const verified = new EternalSafeTransaction(data, {}, Date.now())
  // Safe identity and threshold are mandatory. An unavailable approval for one
  // owner must never invent a vote or discard evidence for another owner.
  const quarantined: SignatureIssue[] = []
  const unavailable = new Set<string>()
  const approved = await Promise.all(
    owners.map(async (owner) => {
      try {
        return (await safe.approvedHashes(owner, hash, read)).gt(0) ? owner : undefined
      } catch {
        unavailable.add(owner)
        return undefined
      }
    }),
  )
  function exclude(issue: SignatureIssue) {
    if (mode === 'strict') throw new Error(issue.message)
    quarantined.push(issue)
  }
  if (tx instanceof EternalSafeTransaction) {
    for (const owner of tx.invalidSigners)
      exclude({ owner, reason: 'invalid', message: 'Duplicate or invalid stored signature' })
  }
  for (const [key, signature] of tx.signatures) {
    const owner = key.toLowerCase()
    let reason: SignatureIssue['reason'] = 'invalid'
    try {
      if (utils.getAddress(signature.signer).toLowerCase() !== owner || verified.signatures.has(owner))
        throw new Error('Invalid or duplicate signer')
      if (!owners.includes(owner)) {
        reason = 'not_owner'
        throw new Error('Unknown or duplicate Safe owner')
      }
      const bytes = signature.data.toLowerCase()
      if (!/^0x([a-f0-9]{2})*$/.test(bytes)) throw new Error('Malformed signature')
      const legacy = tx instanceof EternalSafeTransaction && tx.legacySigners.has(owner)
      const declared = tx instanceof EternalSafeTransaction ? tx.declaredTypes[owner] : undefined
      const slot = bytes === generatePreValidatedSignature(owner).data.toLowerCase()
      let type: ReturnType<typeof signatureType>
      if (legacy && !isDynamic(signature)) {
        const eoa = eoaType(hash, owner, bytes)
        if (eoa) type = eoa
        else if (slot && approved.includes(owner)) type = 'approved_hash'
        else {
          reason = 'pending_rpc'
          const code = await provider.getCode(owner, blockTag)
          reason = 'invalid'
          type = code !== '0x' ? 'eip1271' : signatureType(signature)
        }
      } else type = signatureType(signature)
      if (declared && declared !== type) throw new Error('Stored signature type mismatch')
      const sig = new GoatSafeSignature(owner, bytes, type === 'eip1271')
      if (type === 'approved_hash') {
        if (unavailable.has(owner)) reason = 'pending_rpc'
        if (!approved.includes(owner) || !slot) throw new Error('Missing on-chain approval')
      } else if (type === 'eip1271') {
        const packed = sig.staticPart('41') + sig.dynamicPart()
        reason = 'pending_rpc'
        try {
          if (version.split('+')[0] === '1.5.0') {
            await safe['checkNSignatures(address,bytes32,bytes,uint256)'](constants.AddressZero, hash, packed, 1, read)
          } else {
            const preimage = await safe.encodeTransactionData(...args(data), data.nonce, read)
            await safe['checkNSignatures(bytes32,bytes,bytes,uint256)'](hash, preimage, packed, 1, read)
          }
        } catch (e) {
          if ((e as { code?: string })?.code === 'CALL_EXCEPTION') reason = 'invalid'
          throw e
        }
      } else if (eoaType(hash, owner, bytes) !== type) throw new Error('Invalid owner signature')
      verified.addSignature(sig)
      verified.declaredTypes[owner] = type
    } catch (e) {
      exclude({
        owner,
        reason,
        message: reason === 'pending_rpc' ? 'Could not verify signature via RPC' : (e as Error).message,
      })
    }
  }
  const storedOwners = Array.from(verified.signatures.keys())
  for (const owner of owners) {
    if (unavailable.has(owner) && !verified.signatures.has(owner) && !quarantined.some((x) => x.owner === owner))
      quarantined.push({ owner, reason: 'pending_rpc', message: 'Cannot check on-chain approval' })
    if (approved.includes(owner) && !verified.signatures.has(owner)) {
      verified.addSignature(generatePreValidatedSignature(owner))
      verified.declaredTypes[owner] = 'approved_hash'
    }
  }
  return { verified, threshold, owners, hash, version, nonce: nonce.toNumber(), approved, quarantined, storedOwners }
}

export const selectExecutionSignatures = (
  tx: SafeTransaction,
  owners: string[],
  threshold: number,
  executor: string,
) => {
  const from = executor.toLowerCase()
  const signatures = new Map(tx.signatures)
  if (signatures.size === threshold - 1 && owners.includes(from) && !signatures.has(from)) {
    signatures.set(from, generatePreValidatedSignature(from))
  }
  if (signatures.size < threshold) throw new Error('Not enough verified signatures')
  // Stable tie-breaker within each group, then Safe requires ascending addresses.
  const signers = Array.from(signatures.keys())
    .sort()
    .sort((a, b) => Number(isDynamic(signatures.get(a)!)) - Number(isDynamic(signatures.get(b)!)))
    .slice(0, threshold)
    .sort()
  const selected = new EternalSafeTransaction(tx.data, {}, Date.now())
  for (const signer of signers) selected.addSignature(signatures.get(signer)!)
  return { signers, packed: selected.encodedSignatures() }
}

export const prepareExecution = async (
  provider: providers.Provider,
  scope: SafeScope,
  tx: SafeTransaction,
  executor: string,
) => {
  const { verified, owners, threshold, hash, version, nonce, approved } = await verifySignatures(provider, scope, tx)
  if (nonce !== verified.data.nonce) throw new Error('Safe nonce changed. Review this transaction again.')
  const { signers, packed } = selectExecutionSignatures(verified, owners, threshold, executor)
  const data = new utils.Interface(safeABI).encodeFunctionData('execTransaction', [...args(verified.data), packed])
  const request = { to: utils.getAddress(scope.safeAddress), from: utils.getAddress(executor), data }
  const signatureSet = Array.from(verified.signatures, ([owner, sig]) => [owner, signatureType(sig), sig.data]).sort()
  const snapshot = JSON.stringify([
    scope.chainId,
    version,
    hash,
    nonce,
    owners,
    threshold,
    approved,
    signatureSet,
    request,
  ])
  return { request, signers, snapshot, hash, version }
}

export type PreparedExecution = Awaited<ReturnType<typeof prepareExecution>> & {
  draft?: DraftVersion
}

export const simulateExecution = async (
  provider: providers.Provider,
  execution: PreparedExecution,
  gasLimit?: BigNumber,
) => {
  const result = await provider.call({ ...execution.request, gasLimit })
  return result.toLowerCase() === utils.hexZeroPad('0x01', 32)
}
