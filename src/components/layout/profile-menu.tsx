'use client'

import { CloudUpload, KeyRound, LogOut, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { signOutAction } from '@/app/actions/auth'
import { LocaleSwitcher } from '@/components/i18n/locale-switcher'
import { PwaInstallButton } from '@/components/pwa/pwa-status'
import { useT } from '@/lib/i18n/client'
import {
  listQueuedSubmissions,
  QUEUE_CHANGED_EVENT,
  SUBMISSION_SYNCED_EVENT,
} from '@/lib/offline/submission-queue'
import { initials } from '@/lib/utils'

/**
 * The avatar opens a small account menu. It is the only sign-out on phones, where the sidebar is
 * hidden, and pupils may share a device, so the menu repeats who is signed in above the button.
 * On phones it also holds the language switch and install button, which leave the top bar there.
 *
 * A disclosure (button + panel) rather than an ARIA menu: it holds a heading and forms, not a list
 * of commands needing arrow-key navigation.
 */
export function ProfileMenu({
  name,
  subtitle,
  label,
  username,
  studentId,
  canChangePassword,
}: {
  name: string
  subtitle: string
  label: string
  /** Shown to students so they can see which login this device is using. */
  username?: string | null
  /** Students only: their offline outbox is checked before signing out. */
  studentId?: string
  canChangePassword: boolean
}) {
  const t = useT()
  const pathname = usePathname()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [openedOn, setOpenedOn] = useState(pathname)
  const [queuedCount, refreshQueuedCount] = useQueuedCount(studentId)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const confirmDialog = useRef<HTMLDialogElement>(null)

  // Navigating away closes the menu. Compared during render, so no effect is needed for it.
  if (open && openedOn !== pathname) setOpen(false)

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const unsynced = queuedCount > 0

  return (
    <div className="profile-menu" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="profile-chip"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpenedOn(pathname)
          // The service worker can send queued work in the background, so recount on every open.
          if (!open) void refreshQueuedCount()
          setOpen((current) => !current)
        }}
      >
        <span className="avatar" aria-hidden="true">
          {initials(name)}
        </span>
      </button>

      {open ? (
        <div className="profile-menu-panel" id={panelId}>
          <div className="profile-menu-identity">
            <strong>{name}</strong>
            <small>{subtitle}</small>
            {username ? (
              <small className="profile-menu-username">
                {t('profileMenu.username', { username })}
              </small>
            ) : null}
          </div>

          <div className="profile-menu-phone">
            <div className="profile-menu-row">
              <span>{t('profileMenu.language')}</span>
              <LocaleSwitcher />
            </div>
            <PwaInstallButton />
          </div>

          {canChangePassword ? (
            <Link className="profile-menu-item" href="/reset-password">
              <KeyRound aria-hidden="true" size={16} />
              {t('profileMenu.changePassword')}
            </Link>
          ) : null}

          {unsynced ? (
            <p className="profile-menu-warning" role="status">
              <CloudUpload aria-hidden="true" size={16} />
              <span>
                {queuedCount === 1
                  ? t('profileMenu.unsynced.one')
                  : t('profileMenu.unsynced.other', { count: queuedCount })}
              </span>
            </p>
          ) : null}

          {unsynced ? (
            // A second, deliberate step: on a shared phone the next pupil cannot send this work.
            <button
              className="profile-menu-item danger"
              type="button"
              onClick={() => {
                setOpen(false)
                confirmDialog.current?.showModal()
              }}
            >
              <LogOut aria-hidden="true" size={16} />
              {t('shell.signOut')}
            </button>
          ) : (
            <form action={signOutAction}>
              <button className="profile-menu-item" type="submit">
                <LogOut aria-hidden="true" size={16} />
                {t('shell.signOut')}
              </button>
            </form>
          )}
        </div>
      ) : null}

      {studentId ? (
        <dialog
          className="activity-dialog"
          ref={confirmDialog}
          aria-labelledby={`${panelId}-confirm`}
          onClick={(event) => {
            if (event.target === confirmDialog.current) confirmDialog.current.close()
          }}
        >
          <div className="modal-head">
            <h2 id={`${panelId}-confirm`}>{t('profileMenu.unsynced.title')}</h2>
            <button
              className="close"
              type="button"
              aria-label={t('activity.cancel')}
              onClick={() => confirmDialog.current?.close()}
            >
              <X aria-hidden="true" size={17} />
            </button>
          </div>
          <div className="modal-body">
            <p>
              {queuedCount === 1
                ? t('profileMenu.unsynced.one')
                : t('profileMenu.unsynced.other', { count: queuedCount })}
            </p>
            <form className="modal-actions" action={signOutAction}>
              <button
                className="btn outline"
                type="button"
                autoFocus
                onClick={() => confirmDialog.current?.close()}
              >
                {t('activity.cancel')}
              </button>
              <button className="btn danger-solid" type="submit">
                {t('profileMenu.signOutAnyway')}
              </button>
            </form>
          </div>
        </dialog>
      ) : null}
    </div>
  )
}

/** How many of this student's submissions are still waiting in the offline outbox. */
function useQueuedCount(studentId: string | undefined) {
  const [count, setCount] = useState(0)

  const refresh = useCallback(async () => {
    if (!studentId) return
    try {
      setCount((await listQueuedSubmissions(studentId)).length)
    } catch {
      setCount(0)
    }
  }, [studentId])

  useEffect(() => {
    if (!studentId) return
    const handleChange = () => void refresh()
    const frame = window.requestAnimationFrame(handleChange)
    window.addEventListener(QUEUE_CHANGED_EVENT, handleChange)
    window.addEventListener(SUBMISSION_SYNCED_EVENT, handleChange)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener(QUEUE_CHANGED_EVENT, handleChange)
      window.removeEventListener(SUBMISSION_SYNCED_EVENT, handleChange)
    }
  }, [refresh, studentId])

  return [count, refresh] as const
}
