const isSmartLink = (value: string, origin: string) => {
  try {
    const url = new URL(value)
    return url.origin === origin && url.searchParams.has('tx')
  } catch {
    return false
  }
}

// A Smart Link contains signatures in its query string. Remove only this app's
// legacy entries, without deleting the offline page or unrelated cached pages.
export const purgeSmartLinks = async (storage: CacheStorage, origin: string) => {
  if (!(await storage.has('pages'))) return
  const cache = await storage.open('pages')
  for (const request of await cache.keys()) {
    if (isSmartLink(request.url, origin)) {
      await cache.delete(request, { ignoreVary: true })
    }
  }
}

// Workbox expiration stores full URLs separately, even after Cache.delete().
// Skip absent databases and unknown schemas without creating or upgrading them.
const purgeExpiryMetadata = (origin: string) => {
  const request = indexedDB.open('workbox-expiration')
  request.onupgradeneeded = () => request.transaction?.abort()
  request.onsuccess = () => {
    const db = request.result
    try {
      const store = 'cache-entries'
      if (!db.objectStoreNames.contains(store)) return
      const cursorRequest = db.transaction(store, 'readwrite').objectStore(store).openCursor()
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (!cursor) return
        if (cursor.value?.cacheName === 'pages' && isSmartLink(cursor.value.url, origin)) cursor.delete()
        cursor.continue()
      }
    } finally {
      db.close()
    }
  }
}

export const registerSafeWorker = async () => {
  // Storage permissions and worker registration can fail independently in WebViews.
  try {
    if ('indexedDB' in window) purgeExpiryMetadata(location.origin)
  } catch {
    // IndexedDB is unavailable in this context.
  }
  try {
    if ('caches' in window) await purgeSmartLinks(window.caches, location.origin)
  } catch {
    // Cache Storage is unavailable in this context.
  }
  try {
    if ('serviceWorker' in navigator) await navigator.serviceWorker.register('/sw.js')
  } catch {
    // The static site works without offline support.
  }
}
