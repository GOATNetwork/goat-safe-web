import { utils } from 'ethers'
import { GOAT_MAINNET_CHAIN_ID as chainId } from '@/config/constants'
import local from '@/services/local-storage/local'
import { address, call, check, checkCalls, size } from './calls'
import { encodeMethod, newId, readJSON, type DraftCall, type Method } from './builder'

export type Draft = {
  schemaVersion: 1
  draftId: string
  revision: number
  updatedAt: number
  draftDigest: string
  calls: DraftCall[]
}
export type DraftVersion = Pick<Draft, 'draftId' | 'revision' | 'draftDigest'>
type PackedCall = DraftCall & { methodKey?: string; inputsKey?: string }
type PackedDraft = Omit<Draft, 'calls'> & {
  calls: PackedCall[]
  methods?: Record<string, Method>
  values?: Record<string, DraftCall['inputValues']>
}
const limit = 512 * 1024
// Stored rows are immutable snapshots. Edits replace a row, while reordering
// reuses the same objects and their digests without re-encoding large ABI values.
function freeze(value: unknown) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
  for (const child of Object.values(value)) freeze(child)
  Object.freeze(value)
}
type RowHashes = WeakMap<DraftCall, string>
const digest = (calls: DraftCall[], cache?: RowHashes) => {
  const entries = calls.map((c) => {
    const previous = cache?.get(c)
    if (previous) return previous
    const hash = utils.id(JSON.stringify(c))
    if (cache) {
      freeze(c)
      cache.set(c, hash)
    }
    return hash
  })
  return utils.id(JSON.stringify(entries))
}
export const sameVersion = (a?: DraftVersion, b?: DraftVersion) =>
  a?.draftId === b?.draftId && a?.revision === b?.revision && a?.draftDigest === b?.draftDigest
// The decimal snapshot is a local review constraint, even if display hints are compacted away.
const minimal = ({ id, to, value, data, tokenDecimals }: DraftCall): DraftCall => ({
  id,
  to,
  value,
  data,
  operation: 0,
  ...(tokenDecimals !== undefined && { tokenDecimals }),
})
export const packDraft = (rows: DraftCall[], previous?: DraftVersion, cache?: RowHashes) => {
  checkCalls(rows)
  let compact = false
  const calls = rows.map((c) => {
    if (c.methodFragment && size(JSON.stringify(c.methodFragment)) > 2048) {
      compact = true
      return minimal(c)
    }
    return c
  })
  const draft: PackedDraft = {
    schemaVersion: 1,
    draftId: previous?.draftId ?? newId(),
    revision: (previous?.revision ?? 0) + 1,
    updatedAt: Date.now(),
    draftDigest: '0x' + '0'.repeat(64),
    calls,
  }
  if (size(JSON.stringify(draft)) > limit) {
    compact = true
    const methods: Record<string, Method> = {}
    const keys = new Map<string, string>()
    draft.calls = calls.map((c) => {
      if (!c.methodFragment) return c
      const abi = JSON.stringify(c.methodFragment)
      const methodKey = keys.get(abi) ?? utils.id(abi)
      keys.set(abi, methodKey)
      methods[methodKey] = c.methodFragment
      return { ...minimal(c), methodKey, inputValues: c.inputValues }
    })
    draft.methods = methods
    if (size(JSON.stringify(draft)) > limit) {
      // Repeated ABI values can be retained once without losing editability.
      const values: NonNullable<PackedDraft['values']> = {}
      const valueKeys = new Map<string, string>()
      draft.calls = draft.calls.map((c, i) => {
        if (!c.methodKey || !c.inputValues) return c
        const text = JSON.stringify(c.inputValues)
        const inputsKey = valueKeys.get(text) ?? String(i)
        valueKeys.set(text, inputsKey)
        values[inputsKey] = c.inputValues
        return { ...minimal(c), methodKey: c.methodKey, inputsKey }
      })
      draft.values = values
      if (size(JSON.stringify(draft)) > limit) {
        delete draft.methods
        delete draft.values
        draft.calls = calls.map(minimal)
      }
    }
  }
  const restored = unpack(draft)
  draft.draftDigest = digest(restored, cache)
  return { draft, compact, restored }
}
function unpack(d: PackedDraft) {
  check(d.calls.length <= 200, 'Too many draft calls')
  let expanded = 0
  return d.calls.map((c) => {
    if (!c.methodKey) return c
    const methodFragment = d.methods?.[c.methodKey]
    const inputValues = c.inputsKey !== undefined ? d.values?.[c.inputsKey] : c.inputValues
    check(!!methodFragment && !!inputValues, 'Missing stored ABI or arguments')
    // Limit expansion before hashing or passing locally stored data to ethers.
    expanded += size(JSON.stringify([methodFragment, inputValues]))
    check(expanded <= 2 * 1024 * 1024, 'Draft ABI data exceeds limit')
    return { ...minimal(c), methodFragment, inputValues }
  })
}
export function restoreDraft(text: string): Draft {
  const d = readJSON(text) as PackedDraft
  check(
    d.schemaVersion === 1 &&
      utils.isHexString(d.draftId, 16) &&
      Number.isSafeInteger(d.revision) &&
      d.revision > 0 &&
      Array.isArray(d.calls),
    'Invalid draft header',
  )
  const calls = unpack(d)
  check(d.draftDigest === digest(calls), 'Draft integrity check failed')
  checkCalls(calls)
  const ids = new Set()
  for (const c of calls) {
    check(c.operation === 0 && utils.isHexString(c.id, 16) && !ids.has(c.id), 'Invalid call ID or operation')
    ids.add(c.id)
    const normalized = call(c)
    check(
      c.to === normalized.to && c.value === normalized.value && c.data === normalized.data,
      'Invalid saved transaction',
    )
    if (c.methodFragment)
      check(encodeMethod(c.methodFragment, c.inputValues) === c.data, 'Saved method does not match calldata')
  }
  return { ...d, calls }
}

export class BatchDraftStorage {
  private last?: { text: string; draft: Draft; packed?: PackedDraft }
  private hashes: RowHashes = new WeakMap()
  readonly key: string
  readonly lock: string
  constructor(safe: string) {
    const target = address(safe)
    this.key = 'batchDraft__' + chainId + '__' + target
    this.lock = 'goat-safe-draft:' + chainId + ':' + target
  }
  get fullKey() {
    return local.getPrefixedKey(this.key)
  }
  read() {
    const text = window.localStorage.getItem(this.fullKey)
    if (text === null) return undefined
    if (this.last?.text === text) return this.last.draft
    const draft = restoreDraft(text)
    this.last = { text, draft }
    return draft
  }
  private pack(calls: DraftCall[], current?: Draft) {
    const previous = this.last?.packed
    // A reordered list can reuse the exact ABI dictionary and row encodings.
    // Only the same immutable row objects can reuse their stored representation.
    if (previous?.methods && current && calls.length === current.calls.length) {
      const rows = new Map(current.calls.map((row, i) => [row, previous.calls[i]]))
      const packed: PackedCall[] = []
      for (const row of calls) {
        const found = rows.get(row)
        if (!found) break
        rows.delete(row)
        packed.push(found)
      }
      if (packed.length === calls.length) {
        const draft = {
          ...previous,
          revision: current.revision + 1,
          updatedAt: Date.now(),
          calls: packed,
          draftDigest: digest(calls, this.hashes),
        }
        return { draft, compact: true, restored: calls }
      }
    }
    return packDraft(calls, current, this.hashes)
  }
  async write(expected: DraftVersion | undefined, calls: DraftCall[], automatic = false) {
    const change = () => {
      const current = this.read()
      if (!sameVersion(current, expected)) throw new Error('Draft changed in another tab. Reload or export your copy.')
      const next = calls.length ? this.pack(calls, current) : undefined
      const res = local.trySetItem(this.key, next?.draft ?? null)
      if (!res.ok) throw new Error(res.error)
      if (next) {
        const text = JSON.stringify(next.draft)
        this.last = { text, packed: next.draft, draft: { ...next.draft, calls: next.restored } }
      } else this.last = undefined
      const saved = this.read()
      check(sameVersion(saved, next?.draft), 'Could not verify saved draft')
      return { saved, compact: next?.compact ?? false }
    }
    if (navigator.locks) return navigator.locks.request(this.lock, change)
    if (automatic) throw new Error('Web Locks unavailable. Clear the draft manually.')
    // Keep the fallback synchronous so edits on this page cannot interleave.
    return change()
  }
}
