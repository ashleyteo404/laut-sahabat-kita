'use client'

import { useEffect } from 'react'
import { clearOfflinePages, saveOfflinePages } from '@/lib/offline/page-cache'
import { SUBMISSION_SYNCED_EVENT } from '@/lib/offline/submission-queue'

/**
 * Keeps a saved copy of every page in the menu, so the installed app opens any of them offline,
 * including pages not visited yet. Saves on opening, on reconnecting, on returning to the app, and
 * straight after work is sent, so the copies show the latest progress.
 */
export function OfflinePages({ owner, paths }: { owner: string; paths: string[] }) {
  const pathKey = paths.join('|')

  useEffect(() => {
    const list = pathKey.split('|')
    const save = (force = false) => void saveOfflinePages(owner, list, force).catch(() => undefined)
    const handleOnline = () => save()
    const handleVisible = () => {
      if (document.visibilityState === 'visible') save()
    }
    const handleSynced = () => save(true)

    save()
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisible)
    window.addEventListener(SUBMISSION_SYNCED_EVENT, handleSynced)
    return () => {
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisible)
      window.removeEventListener(SUBMISSION_SYNCED_EVENT, handleSynced)
    }
  }, [owner, pathKey])

  return null
}

/** On the sign-in page: whoever signed out, their saved pages must not stay on a shared device. */
export function ClearOfflinePages() {
  useEffect(() => {
    void clearOfflinePages().catch(() => undefined)
  }, [])
  return null
}
