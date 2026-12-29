import { update } from 'idb-keyval'

const localClaims = new Set<string>()
const limit = 512
// One read/write transaction serializes contenders across same-origin tabs.
// Keep a bounded recent list. Never tie pending cleanup to storage availability.
export async function claimSuccess(chainId: string, safe: string, hash: string) {
  const id = [chainId, safe, hash, 'success'].join(':').toLowerCase()
  if (localClaims.has(id)) return false
  localClaims.add(id)
  if (localClaims.size > limit) localClaims.delete(localClaims.values().next().value!)
  let first = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      update<string[]>('goat-safe:execution-notices', (previous) => {
        const seen = Array.isArray(previous) ? previous : []
        first = !seen.includes(id)
        return first ? [...seen.slice(1 - limit), id] : seen
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Notification storage timeout')), 3000)
      }),
    ])
    return first
  } catch {
    // Without IndexedDB only this tab can suppress duplicates.
    return true
  } finally {
    clearTimeout(timeout)
  }
}
