import { utils, type providers } from 'ethers'
import type { DraftVersion } from './batch/draft'
import { BatchDraftStorage } from './batch/draft'
import { TxEvent, txDispatch } from './txEvents'
import local from '@/services/local-storage/local'
import { LS_NAMESPACE, POLLING_INTERVAL } from '@/config/constants'

type Receipt = providers.TransactionReceipt
type Outcome = 'pending' | 'unverified' | 'success' | 'failure' | 'reverted' | 'cancelled'
export type Submission = {
  txId: string
  chainId: string
  safeAddress: string
  version: string
  expected: string
  hash: string
  sender: string
  nonce?: number
  submittedBlock: number
  submittedAt: number
  replacement?: string
  nextBlock?: number
  status: Outcome
  draft?: DraftVersion
}
const interfaces = [false, true].map(
  (indexed) =>
    new utils.Interface(
      ['ExecutionSuccess', 'ExecutionFailure'].map(
        (name) => 'event ' + name + '(bytes32 ' + (indexed ? 'indexed ' : '') + 'txHash,uint256 payment)',
      ),
    ),
)
export const receiptOutcome = (
  record: Pick<Submission, 'safeAddress' | 'version' | 'expected'>,
  receipt?: Receipt,
): Outcome => {
  if (!receipt) return 'pending'
  if (receipt.status === 0) return 'reverted'
  if (receipt.status !== 1) return 'unverified'
  const iface = interfaces[record.version === '1.3.0' ? 0 : 1]
  const matches = []
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== record.safeAddress.toLowerCase()) continue
    try {
      const parsed = iface.parseLog(log)
      if (parsed.args.txHash.toLowerCase() === record.expected.toLowerCase()) matches.push(parsed.name)
    } catch {
      /* Different event or incompatible Safe version. */
    }
  }
  if (matches.length !== 1) return 'unverified'
  return matches[0] === 'ExecutionSuccess' ? 'success' : 'failure'
}
const key = (chain: string, id: string) => 'execution__' + chain + '__' + id.toLowerCase()
const memory = new Map<string, Submission>()
export const readSubmission = (chain: string, id: string) =>
  memory.get(key(chain, id)) ?? local.getItem<Submission>(key(chain, id))
export const submissionEvent = 'goat-safe-execution'
export const pending = (s: Submission) => s.status === 'pending'
const save = (s: Submission) => {
  const name = key(s.chainId, s.txId)
  const ok = local.trySetItem(name, s).ok
  if (ok) memory.delete(name)
  else memory.set(name, s)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(submissionEvent))
}
export const unsavedSubmission = (chain: string, id: string) => memory.has(key(chain, id))
const completed = new Set<string>()
const conclude = (s: Submission, status: Outcome, hash?: string) => {
  if (completed.has(s.hash)) return
  const current = readSubmission(s.chainId, s.txId)
  if (current && (current.hash !== s.hash || (!pending(current) && current.status !== 'unverified'))) return
  if (hash && hash !== s.hash) s.replacement = hash
  s.status = status
  save(s)
  if (pending(s) || status === 'unverified') return
  completed.add(s.hash)
  const { txId, safeAddress, chainId } = s
  if (status === 'success') {
    txDispatch(TxEvent.PROCESSED, { txId, safeAddress, chainId })
    if (s.draft) void new BatchDraftStorage(safeAddress).write(s.draft, [], true).catch(() => undefined)
  } else if (status === 'reverted') {
    txDispatch(TxEvent.REVERTED, { txId, chainId, safeAddress, error: new Error('Transaction reverted by EVM') })
  } else {
    txDispatch(TxEvent.FAILED, {
      txId,
      chainId,
      safeAddress,
      error: new Error(
        status === 'cancelled'
          ? 'Transaction cancelled'
          : 'Safe execution failed on-chain. The Safe nonce was consumed.',
      ),
    })
  }
}
export function watchSubmission(s: Submission, response: providers.TransactionResponse) {
  save(s)
  void response
    .wait()
    .then((r) => conclude(s, receiptOutcome(s, r), r.transactionHash))
    .catch((err) => {
      const receipt = err.receipt as Receipt | undefined
      if (err.code === 'TRANSACTION_REPLACED' && err.reason === 'cancelled' && receipt?.status === 1) {
        conclude(s, 'cancelled', receipt.transactionHash)
      } else if (receipt) conclude(s, receiptOutcome(s, receipt), receipt.transactionHash)
      else if (err.replacement?.hash) conclude(s, 'pending', err.replacement.hash)
      // Timeout or RPC failure leaves the journal pending for the polling path.
    })
}
// Some RPC endpoints retain receipts and logs but prune historical account
// state. Scan bounded ranges, then verify the matching receipt independently.
async function findExecution(provider: providers.JsonRpcProvider, s: Submission, tip: number) {
  const iface = interfaces[s.version === '1.3.0' ? 0 : 1]
  const topics = ['ExecutionSuccess', 'ExecutionFailure'].map((name) => iface.getEventTopic(name))
  const fromBlock = s.nextBlock ?? s.submittedBlock
  if (fromBlock > tip) return false
  const toBlock = Math.min(tip, fromBlock + 1999)
  const logs = await provider.getLogs({
    address: s.safeAddress,
    fromBlock,
    toBlock,
    topics: s.version === '1.3.0' ? [topics] : [topics, s.expected],
  })
  const hashes = new Set<string>()
  for (const log of logs) {
    if (log.removed || log.address.toLowerCase() !== s.safeAddress.toLowerCase()) continue
    try {
      if (iface.parseLog(log).args.txHash.toLowerCase() === s.expected.toLowerCase()) hashes.add(log.transactionHash)
    } catch {
      /* Ignore unrelated or malformed logs. */
    }
  }
  if (hashes.size > 1) {
    conclude(s, 'unverified')
    return true
  }
  for (const hash of hashes) {
    // The same Safe proposal can be mined by someone else. Only an outer
    // transaction from our sender at our nonce can replace our submission.
    if (![s.hash, s.replacement].some((h) => h?.toLowerCase() === hash.toLowerCase())) {
      const replacement = await provider.getTransaction(hash).catch(() => null)
      if (
        !replacement ||
        s.nonce === undefined ||
        replacement.nonce !== s.nonce ||
        replacement.from.toLowerCase() !== s.sender.toLowerCase() ||
        replacement.hash.toLowerCase() !== hash.toLowerCase()
      ) {
        conclude(s, 'unverified')
        return true
      }
    }
    const receipt = await provider.getTransactionReceipt(hash)
    const result =
      receipt && receipt.transactionHash.toLowerCase() === hash.toLowerCase()
        ? receiptOutcome(s, receipt)
        : 'unverified'
    if (result === 'success' || result === 'failure') conclude(s, result, hash)
    else conclude(s, 'unverified')
    return true
  }
  if (toBlock < tip) {
    conclude({ ...s, nextBlock: toBlock + 1 }, 'pending')
    return true
  }
  return false
}

export async function recoverSubmission(provider: providers.JsonRpcProvider, s: Submission, manual = false) {
  if (!pending(s) && !(manual && s.status === 'unverified')) return
  if (String((await provider.getNetwork()).chainId) !== s.chainId) throw new Error('Wrong RPC network')
  if (manual) s = { ...s, nextBlock: undefined }
  const hash = s.replacement ?? s.hash
  const receipt = await provider.getTransactionReceipt(hash)
  if (receipt) {
    if (receipt.transactionHash?.toLowerCase() !== hash.toLowerCase()) {
      conclude(s, 'unverified')
      return
    }
    if (s.replacement) {
      const replacement = await provider.getTransaction(hash)
      if (
        replacement &&
        replacement.to?.toLowerCase() === replacement.from.toLowerCase() &&
        replacement.data === '0x' &&
        replacement.value.isZero() &&
        receipt.status === 1
      ) {
        conclude(s, 'cancelled', hash)
        return
      }
    }
    conclude(s, receiptOutcome(s, receipt), hash)
    return
  }
  if (s.nonce === undefined) {
    const tx = await provider.getTransaction(hash)
    if (tx?.from && tx.nonce != null) {
      conclude({ ...s, sender: tx.from, nonce: tx.nonce }, 'pending')
      return
    }
  }
  const consumed =
    s.nonce !== undefined && !!s.sender && (await provider.getTransactionCount(s.sender, 'latest')) > s.nonce
  if (!consumed && s.nonce !== undefined && !manual) return
  const tip = await provider.getBlockNumber()
  let unavailable = false
  try {
    if (await findExecution(provider, s, tip)) return
  } catch {
    // A restricted eth_getLogs endpoint may still provide historical nonces.
    unavailable = true
  }
  if (!consumed || s.nonce === undefined) {
    if (unavailable || manual || Date.now() - s.submittedAt > 24 * 60 * 60 * 1000) conclude(s, 'unverified')
    else if (tip >= s.submittedBlock) conclude({ ...s, nextBlock: Math.max(s.submittedBlock, tip - 2) }, 'pending')
    return
  }
  // A nonce change alone cannot distinguish a cancellation from a Safe
  // execution. Find the actual replacement (including a reverted transaction).
  try {
    let low = s.submittedBlock,
      high = tip
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if ((await provider.getTransactionCount(s.sender, mid)) > s.nonce) high = mid
      else low = mid + 1
    }
    const block = await provider.getBlockWithTransactions(low)
    const tx = block.transactions.find((t) => t.from.toLowerCase() === s.sender.toLowerCase() && t.nonce === s.nonce)
    if (tx && tx.hash !== hash) {
      conclude(s, 'pending', tx.hash)
      return
    }
  } catch {
    // The node may have pruned account state. Do not poll the same
    // unavailable block indefinitely or infer success from the sender nonce.
  }
  conclude(s, 'unverified')
}

export function resumeExecutions(provider: providers.JsonRpcProvider, chain: string) {
  let stopped = false,
    running = false
  const poll = async () => {
    if (stopped || running) return
    running = true
    try {
      const prefix = 'execution__' + chain + '__'
      const keys = new Set(memory.keys())
      try {
        for (const k of Object.keys(window.localStorage))
          if (k.startsWith(LS_NAMESPACE + prefix)) keys.add(k.slice(LS_NAMESPACE.length))
      } catch {
        /* use memory */
      }
      for (const k of keys) {
        if (stopped || !k.startsWith(prefix)) continue
        const s = readSubmission(chain, k.slice(prefix.length))
        if (!s || !pending(s)) continue
        try {
          await recoverSubmission(provider, s)
        } catch {
          /* Retry without broadcasting again. */
        }
      }
    } finally {
      running = false
    }
  }
  void poll()
  const interval = setInterval(poll, POLLING_INTERVAL)
  return () => {
    stopped = true
    clearInterval(interval)
  }
}
