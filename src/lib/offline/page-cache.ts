'use client'

const SAVED_AT_KEY = 'lsk-pages-saved-at'
/** Must match PAGE_CACHE in public/sw.js. */
const PAGE_CACHE = 'lsk-pages-v1'
/** How often pages are re-saved while the app is open and online. */
const SAVE_INTERVAL_MS = 5 * 60 * 1000

let saving = false

/**
 * Asks the service worker to save fresh copies of these pages for offline use. Throttled, because
 * each save renders every page on the server; `force` skips that, e.g. after work has been sent.
 * Only a save the worker confirms counts: an older worker that ignores the request (one waiting to
 * be replaced by an update) leaves the next attempt free to try again.
 */
export async function saveOfflinePages(owner: string, paths: string[], force = false) {
  if (!('serviceWorker' in navigator) || !navigator.onLine || saving) return
  const last = Number(localStorage.getItem(SAVED_AT_KEY) ?? 0)
  // Recently saved only counts if the copies still exist: the browser, a sign-out or an older app
  // version may have left a timestamp without them.
  const recent = Date.now() - last < SAVE_INTERVAL_MS
  if (!force && recent && 'caches' in window && (await caches.has(PAGE_CACHE))) return
  const worker = (await navigator.serviceWorker.ready).active
  if (!worker) return

  saving = true
  try {
    const saved = await new Promise<number>((resolve) => {
      const channel = new MessageChannel()
      // Rendering every page can be slow on a first visit; give up waiting, not saving.
      const timer = window.setTimeout(() => resolve(0), 120_000)
      channel.port1.onmessage = (event: MessageEvent<{ saved?: number }>) => {
        window.clearTimeout(timer)
        resolve(typeof event.data?.saved === 'number' ? event.data.saved : 0)
      }
      worker.postMessage({ type: 'SAVE_PAGES', owner, paths }, [channel.port2])
    })
    if (saved > 0) localStorage.setItem(SAVED_AT_KEY, String(Date.now()))
  } finally {
    saving = false
  }
}

/**
 * Deletes the saved pages, which hold the previous user's own work. Done directly as well as through
 * the worker, so it also works before the worker has taken control.
 */
export async function clearOfflinePages() {
  localStorage.removeItem(SAVED_AT_KEY)
  if (!('caches' in window)) return
  const keys = await caches.keys()
  await Promise.all(
    keys.filter((key) => key.startsWith('lsk-pages-')).map((key) => caches.delete(key)),
  )
}
