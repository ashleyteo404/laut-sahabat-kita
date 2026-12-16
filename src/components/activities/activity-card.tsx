'use client'

import { CloudUpload, ImagePlus, PencilLine, RotateCw, Trash2, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useActionMessage, useLocale, useT } from '@/lib/i18n/client'
import { shrinkPhoto } from '@/lib/offline/shrink-photo'
import {
  getQueuedSubmission,
  QUEUE_CHANGED_EVENT,
  queuedPhotos,
  type QueuedSubmission,
  removeQueuedSubmission,
  requestBackgroundSubmissionSync,
  saveQueuedSubmission,
  SUBMISSION_SYNCED_EVENT,
  syncQueuedSubmissions,
} from '@/lib/offline/submission-queue'
import {
  MAX_PHOTOS,
  MAX_REFLECTION_LENGTH,
  MIN_REFLECTION_LENGTH,
  PHOTO_TYPES,
  photoProblem,
  reflectionProblem,
} from '@/lib/submissions/rules'
import type { Activity, Submission } from '@/lib/types'
import { formatFileSize } from '@/lib/utils'

// Narrow unions rather than the whole key space: t() can then prove none of these interpolate.
type ActivityErrorKey =
  | 'action.submission.reflectionTooShort'
  | 'action.submission.reflectionTooLong'
  | 'action.submission.photoRequired'
  | 'action.submission.photoTooLarge'
  | 'action.submission.photoWrongType'
  | 'action.submission.tooManyPhotos'
  | 'activity.photosStillPreparing'
  | 'activity.deviceSaveFailed'
  | 'activity.deviceRetryFailed'
  | 'activity.deviceRemoveFailed'

type ActivityMessageKey =
  | 'activity.saved'
  | 'activity.uploaded'
  | 'activity.retryUploaded'
  | 'activity.stillWaiting'
  | 'activity.editSaved'

/**
 * A photo in the form: newly picked (`file` is null while it is shrunk on the device), or already
 * sent with work being edited, identified by its storage path.
 */
type PickedPhoto =
  | { id: string; kind: 'new'; file: File | null }
  | { id: string; kind: 'sent'; path: string; url: string | null }

/**
 * A photo preview with a shimmer until it has loaded. A local Blob gets an object URL made and
 * revoked by the ref callback, so it lives exactly as long as the image element; a signed URL from
 * the server is used as is. With neither, it is a placeholder for a photo still being prepared.
 */
function PhotoThumb({ photo, src, alt }: { photo?: Blob | null; src?: string; alt: string }) {
  const [loaded, setLoaded] = useState(false)
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) return
      // A server-rendered image can finish loading before React attaches onLoad.
      if (image.complete && image.naturalWidth > 0) setLoaded(true)
      if (!photo) return
      const url = URL.createObjectURL(photo)
      image.src = url
      return () => URL.revokeObjectURL(url)
    },
    [photo],
  )
  const ready = Boolean(photo || src)
  return (
    <span className={`photo-thumb${loaded ? ' loaded' : ''}`} aria-busy={!loaded}>
      {ready ? (
        <>
          {/* next/image cannot optimise a local object URL or a short-lived signed URL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={attach} src={src} alt={alt} onLoad={() => setLoaded(true)} />
        </>
      ) : null}
    </span>
  )
}

function SubmitButton({
  saving,
  disabled,
  editing,
}: {
  saving: boolean
  disabled: boolean
  editing: boolean
}) {
  const t = useT()
  return (
    <button className="btn" type="submit" disabled={saving || disabled}>
      {saving
        ? editing
          ? t('activity.edit.saving')
          : t('activity.submit.saving')
        : editing
          ? t('activity.edit.save')
          : t('activity.submit.send')}
    </button>
  )
}

export function ActivityCard({
  activity,
  submission,
  studentId,
}: {
  activity: Activity
  submission?: Submission
  studentId: string
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const removeDialogRef = useRef<HTMLDialogElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const reflectionRef = useRef<HTMLTextAreaElement>(null)
  const router = useRouter()
  const t = useT()
  const locale = useLocale()
  const actionMessage = useActionMessage()
  const [photos, setPhotos] = useState<PickedPhoto[]>([])
  const [reflectionLength, setReflectionLength] = useState(0)
  const [queuedSubmission, setQueuedSubmission] = useState<QueuedSubmission | null>(null)
  const [saving, setSaving] = useState(false)
  // Feedback is held as dictionary keys so it re-renders in the reader's current language.
  const [messageKey, setMessageKey] = useState<ActivityMessageKey | null>(null)
  const [errorKey, setErrorKey] = useState<ActivityErrorKey | null>(null)
  const [editing, setEditing] = useState(false)
  /** Text an edit starts from when it is not the sent version: a queued edit being reopened. */
  const [editText, setEditText] = useState<string | null>(null)
  const isComplete = submission?.status === 'approved'
  const isPending = submission?.status === 'pending'
  const isQueued = Boolean(queuedSubmission)
  const canSubmit = !isComplete && !isPending && !isQueued
  // Stops by itself if a teacher reviews the work while the pupil is editing it.
  const editingPending = editing && isPending && Boolean(submission)
  const showForm = canSubmit || editingPending
  const draftKey = `lsk-reflection-${studentId}-${activity.id}`

  const refreshQueuedSubmission = useCallback(async () => {
    try {
      setQueuedSubmission(await getQueuedSubmission(studentId, activity.id))
    } catch {
      setQueuedSubmission(null)
    }
  }, [studentId, activity.id])

  useEffect(() => {
    const initialRefreshFrame = window.requestAnimationFrame(() => {
      void refreshQueuedSubmission()
    })
    const handleQueueChange = () => void refreshQueuedSubmission()
    const handleSynced = () => {
      void refreshQueuedSubmission()
      router.refresh()
    }
    window.addEventListener(QUEUE_CHANGED_EVENT, handleQueueChange)
    window.addEventListener(SUBMISSION_SYNCED_EVENT, handleSynced)
    return () => {
      window.cancelAnimationFrame(initialRefreshFrame)
      window.removeEventListener(QUEUE_CHANGED_EVENT, handleQueueChange)
      window.removeEventListener(SUBMISSION_SYNCED_EVENT, handleSynced)
    }
  }, [refreshQueuedSubmission, router])

  const sentReflection = submission?.reflection ?? ''
  useEffect(() => {
    if (!canSubmit && !editingPending) return
    // Deferred a frame, like the queue refresh above, so the text is filled in after hydration.
    // New work restores the pupil's draft; an edit starts from what they sent.
    const frame = window.requestAnimationFrame(() => {
      if (!reflectionRef.current) return
      reflectionRef.current.value = canSubmit
        ? (localStorage.getItem(draftKey) ?? '')
        : (editText ?? sentReflection)
      setReflectionLength(reflectionRef.current.value.trim().length)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [canSubmit, editingPending, draftKey, editText, sentReflection])

  /** Whatever the queue last recorded, rendered in the current language. */
  function queuedError(saved: QueuedSubmission | null) {
    if (!saved) return null
    if (saved.lastErrorKey) {
      return actionMessage(saved.lastErrorKey, saved.lastErrorValues ?? undefined)
    }
    return saved.lastError
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setErrorKey(null)
    setMessageKey(null)

    const formData = new FormData(event.currentTarget)
    const reflection = String(formData.get('reflection') ?? '').trim()
    const ready = photos.flatMap((photo) =>
      photo.kind === 'new' && photo.file ? [photo.file] : [],
    )
    const kept = photos.flatMap((photo) => (photo.kind === 'sent' ? [photo.path] : []))
    const total = ready.length + kept.length
    const stillPreparing = photos.some((photo) => photo.kind === 'new' && !photo.file)

    // These keys are deliberately the same ones the upload endpoint returns, so the two validation
    // layers cannot drift apart.
    const problem: ActivityErrorKey | null =
      reflectionProblem(reflection) ??
      (stillPreparing ? 'activity.photosStillPreparing' : null) ??
      (activity.mode === 'field' && total === 0 ? 'action.submission.photoRequired' : null) ??
      (total > MAX_PHOTOS ? 'action.submission.tooManyPhotos' : null) ??
      ready.map(photoProblem).find(Boolean) ??
      null
    if (problem) {
      setErrorKey(problem)
      return
    }

    // New work and edits to work already sent both go through the device queue, so either can be
    // saved offline and sent when the connection returns.
    const isEdit = editingPending && Boolean(submission)
    setSaving(true)
    const queued: QueuedSubmission = {
      id: crypto.randomUUID(),
      studentId,
      activityId: activity.id,
      reflection,
      photos: ready.map((file) => ({ blob: file, name: file.name })),
      editOf: isEdit ? submission?.id : null,
      keepPaths: isEdit ? kept : [],
      photo: null,
      photoName: null,
      photoType: null,
      createdAt: new Date().toISOString(),
      attempts: 0,
      state: 'queued',
      lastError: null,
    }

    try {
      await saveQueuedSubmission(queued)
      setQueuedSubmission(queued)
      formRef.current?.reset()
      setPhotos([])
      setReflectionLength(0)
      if (isEdit) {
        setEditing(false)
        setEditText(null)
        // A saved edit is done from the pupil's side, sent or waiting on the device.
        dialogRef.current?.close()
      } else {
        localStorage.removeItem(draftKey)
      }
      setMessageKey('activity.saved')

      void requestBackgroundSubmissionSync().catch(() => undefined)
      if (navigator.onLine) {
        await syncQueuedSubmissions(studentId)
        const remaining = await getQueuedSubmission(studentId, activity.id)
        setQueuedSubmission(remaining)
        if (!remaining) {
          setMessageKey(isEdit ? 'activity.editSaved' : 'activity.uploaded')
          dialogRef.current?.close()
          router.refresh()
        }
      }
    } catch {
      setErrorKey('activity.deviceSaveFailed')
    } finally {
      setSaving(false)
    }
  }

  function startEdit() {
    if (!submission) return
    setPhotos(
      submission.evidence.map((photo) => ({
        id: crypto.randomUUID(),
        kind: 'sent' as const,
        path: photo.path,
        url: photo.url,
      })),
    )
    setMessageKey(null)
    setErrorKey(null)
    setEditText(null)
    setEditing(true)
  }

  function cancelEdit() {
    setEditing(false)
    setEditText(null)
    setPhotos([])
    setErrorKey(null)
  }

  async function retryQueuedSubmission() {
    setSaving(true)
    setErrorKey(null)
    try {
      await syncQueuedSubmissions(studentId, true)
      const saved = await getQueuedSubmission(studentId, activity.id)
      setQueuedSubmission(saved)
      if (!saved) {
        setMessageKey('activity.retryUploaded')
        dialogRef.current?.close()
        router.refresh()
      } else if (!saved.lastErrorKey && !saved.lastError) {
        setMessageKey('activity.stillWaiting')
      }
    } catch {
      setErrorKey('activity.deviceRetryFailed')
    } finally {
      setSaving(false)
    }
  }

  async function discardQueuedSubmission() {
    if (!queuedSubmission) return
    removeDialogRef.current?.close()
    try {
      await removeQueuedSubmission(queuedSubmission.id)
      setQueuedSubmission(null)
      setMessageKey(null)
    } catch {
      setErrorKey('activity.deviceRemoveFailed')
    }
  }

  async function handlePhotoPick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    // Cleared so picking the same photo again after removing it still fires a change.
    input.value = ''
    setMessageKey(null)
    setErrorKey(null)

    const room = MAX_PHOTOS - photos.length
    if (files.length > room) setErrorKey('action.submission.tooManyPhotos')
    const accepted = files.slice(0, Math.max(0, room))
    const added = accepted.map(() => ({
      id: crypto.randomUUID(),
      kind: 'new' as const,
      file: null,
    }))
    setPhotos((current) => [...current, ...added])

    await Promise.all(
      accepted.map(async (file, index) => {
        const id = added[index].id
        const shrunk = await shrinkPhoto(file)
        const problem = photoProblem(shrunk)
        if (problem) {
          setErrorKey(problem)
          setPhotos((current) => current.filter((photo) => photo.id !== id))
          return
        }
        setPhotos((current) =>
          current.map((photo) =>
            photo.id === id && photo.kind === 'new' ? { ...photo, file: shrunk } : photo,
          ),
        )
      }),
    )
  }

  function removePhoto(id: string) {
    setErrorKey(null)
    setPhotos((current) => current.filter((photo) => photo.id !== id))
  }

  /**
   * Puts work the server refused back into the form, photos included, so the pupil can fix it
   * rather than lose it. The queued copy is removed; the form becomes the only copy again.
   */
  async function editQueuedSubmission() {
    if (!queuedSubmission) return
    const saved = queuedSubmission
    const added = queuedPhotos(saved).map((photo) => ({
      id: crypto.randomUUID(),
      kind: 'new' as const,
      file: new File([photo.blob], photo.name, { type: photo.blob.type }),
    }))
    try {
      if (saved.editOf) {
        // A queued edit reopens as an edit, with the sent photos it kept and the ones it added.
        const keep = saved.keepPaths ?? []
        const sent = (submission?.evidence ?? [])
          .filter((photo) => keep.includes(photo.path))
          .map((photo) => ({
            id: crypto.randomUUID(),
            kind: 'sent' as const,
            path: photo.path,
            url: photo.url,
          }))
        setPhotos([...sent, ...added])
        setEditText(saved.reflection)
        setEditing(true)
      } else {
        localStorage.setItem(draftKey, saved.reflection)
        setPhotos(added)
      }
      await removeQueuedSubmission(saved.id)
      setQueuedSubmission(null)
      setMessageKey(null)
      setErrorKey(null)
    } catch {
      setErrorKey('activity.deviceRemoveFailed')
    }
  }

  const savedPhotos = queuedSubmission ? queuedPhotos(queuedSubmission) : []
  // Work already sent shows its photos; a queued edit shows only the sent photos it keeps.
  const serverPhotos = !queuedSubmission
    ? (submission?.evidenceUrls ?? [])
    : queuedSubmission.editOf
      ? (submission?.evidence ?? []).flatMap((photo) =>
          photo.url && queuedSubmission.keepPaths?.includes(photo.path) ? [photo.url] : [],
        )
      : []
  // A queued edit can only be reopened while the work still waits for review.
  const canReopenQueued = !queuedSubmission?.editOf || isPending
  const reflectionShort = Math.max(0, MIN_REFLECTION_LENGTH - reflectionLength)
  const preparing = photos.some((photo) => photo.kind === 'new' && !photo.file)

  const modeLabel = activity.mode === 'field' ? t('activity.mode.field') : t('activity.mode.online')

  return (
    <>
      <article className="module-card">
        <div className="module-card-top">
          <span className="module-icon">{activity.icon}</span>
          <span className={`module-mode ${activity.mode}`}>{modeLabel}</span>
        </div>
        <h3>{activity.title}</h3>
        <p>{activity.description}</p>
        <div className="module-meta">
          <span>▷ {t('activity.minutes', { minutes: activity.minutes })}</span>
          <button type="button" onClick={() => dialogRef.current?.showModal()}>
            {isComplete
              ? t('activity.open.review')
              : isPending
                ? t('activity.open.pending')
                : isQueued
                  ? t('activity.open.queued')
                  : submission?.status === 'returned'
                    ? t('activity.open.returned')
                    : t('activity.open.begin')}{' '}
            →
          </button>
        </div>
      </article>
      <dialog
        className="activity-dialog"
        ref={dialogRef}
        onClick={(event) => {
          if (event.target === dialogRef.current) dialogRef.current.close()
        }}
      >
        <div className="modal-head">
          <div>
            <h2>{activity.title}</h2>
          </div>
          <button
            className="close"
            type="button"
            aria-label={t('activity.close')}
            onClick={() => dialogRef.current?.close()}
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
        <div className="modal-body">
          <p>{activity.description}</p>
          <div className="steps">
            {activity.steps.map((step, index) => (
              <div className="step" key={index}>
                <b>{index + 1}</b>
                <span>{step}</span>
              </div>
            ))}
          </div>
          {submission?.status === 'returned' && (
            <div className="quote">
              {t('activity.returnedBy')} {submission.review_note || t('activity.returnedFallback')}
            </div>
          )}
          {!showForm ? (
            <div className="empty">
              <span>{isQueued ? <CloudUpload size={23} /> : isComplete ? '✓' : '▷'}</span>
              <strong>
                {isQueued
                  ? queuedSubmission?.state === 'needs_attention'
                    ? t('activity.state.needsAttention')
                    : t('activity.state.savedOnDevice')
                  : isComplete
                    ? t('activity.state.complete')
                    : t('activity.state.awaitingApproval')}
              </strong>
              {savedPhotos.length || serverPhotos.length ? (
                <div className="photo-grid saved">
                  {savedPhotos.map((photo, index) => (
                    <PhotoThumb
                      key={`${queuedSubmission?.id}-${index}`}
                      photo={photo.blob}
                      alt={t('activity.photoAlt', { number: index + 1 })}
                    />
                  ))}
                  {serverPhotos.map((url, index) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      <PhotoThumb src={url} alt={t('activity.photoAlt', { number: index + 1 })} />
                    </a>
                  ))}
                </div>
              ) : null}
              <p>{queuedSubmission?.reflection ?? submission?.reflection}</p>
              {isPending && !isQueued ? (
                <>
                  {messageKey ? <p className="form-success">{t(messageKey)}</p> : null}
                  <div className="queued-actions">
                    <button className="btn sm" type="button" onClick={startEdit}>
                      <PencilLine size={14} /> {t('activity.edit.start')}
                    </button>
                  </div>
                </>
              ) : null}
              {isQueued ? (
                <>
                  <small className="queued-detail">
                    {(errorKey && t(errorKey)) ??
                      queuedError(queuedSubmission) ??
                      (messageKey && t(messageKey)) ??
                      t('activity.queued.autoUpload')}
                  </small>
                  <div className="queued-actions">
                    {queuedSubmission?.state === 'needs_attention' && canReopenQueued ? (
                      <button
                        className="btn sm"
                        type="button"
                        disabled={saving}
                        onClick={editQueuedSubmission}
                      >
                        <PencilLine size={14} /> {t('activity.queued.edit')}
                      </button>
                    ) : null}
                    <button
                      className={`btn sm${queuedSubmission?.state === 'needs_attention' ? ' outline' : ''}`}
                      type="button"
                      disabled={saving}
                      onClick={retryQueuedSubmission}
                    >
                      <RotateCw size={14} />{' '}
                      {saving ? t('sync.syncing') : t('activity.queued.syncNow')}
                    </button>
                    <button
                      className="btn outline sm"
                      type="button"
                      disabled={saving}
                      onClick={() => removeDialogRef.current?.showModal()}
                    >
                      <Trash2 size={14} /> {t('activity.queued.remove')}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <form ref={formRef} onSubmit={handleSubmit}>
              <input type="hidden" name="activityId" value={activity.id} />
              {activity.mode === 'field' && (
                <div className="field">
                  <span className="field-label" id={`photos-${activity.id}`}>
                    {t('activity.photoLabel')}
                  </span>
                  {photos.length ? (
                    <div className="photo-grid" aria-labelledby={`photos-${activity.id}`}>
                      {photos.map((photo, index) => (
                        <figure className="photo-tile" key={photo.id}>
                          {photo.kind === 'sent' ? (
                            <PhotoThumb
                              src={photo.url ?? undefined}
                              alt={t('activity.photoAlt', { number: index + 1 })}
                            />
                          ) : (
                            <PhotoThumb
                              photo={photo.file}
                              alt={t('activity.photoAlt', { number: index + 1 })}
                            />
                          )}
                          <figcaption>
                            {photo.kind === 'sent'
                              ? t('activity.photoSent')
                              : photo.file
                                ? formatFileSize(photo.file.size, locale)
                                : t('activity.photoPreparing')}
                          </figcaption>
                          <button
                            className="photo-remove"
                            type="button"
                            aria-label={t('activity.photoRemove', { number: index + 1 })}
                            onClick={() => removePhoto(photo.id)}
                          >
                            <X aria-hidden="true" size={14} />
                          </button>
                        </figure>
                      ))}
                    </div>
                  ) : null}
                  {photos.length < MAX_PHOTOS ? (
                    <div className={`upload${photos.length ? ' compact' : ''}`}>
                      <input
                        id={`photo-${activity.id}`}
                        type="file"
                        multiple
                        accept={PHOTO_TYPES.join(',')}
                        aria-describedby={`photos-${activity.id}`}
                        onChange={handlePhotoPick}
                      />
                      {photos.length ? (
                        <strong className="upload-more">
                          <ImagePlus aria-hidden="true" size={15} />
                          {t('activity.photoAddMore', { count: photos.length, max: MAX_PHOTOS })}
                        </strong>
                      ) : (
                        <>
                          <strong>{t('activity.photoPrompt')}</strong>
                          <small>{t('activity.photoHint', { max: MAX_PHOTOS })}</small>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
              <div className="field">
                <label htmlFor={`reflection-${activity.id}`}>
                  {activity.mode === 'field'
                    ? t('activity.reflection.fieldLabel')
                    : t('activity.reflection.onlineLabel')}
                </label>
                <textarea
                  id={`reflection-${activity.id}`}
                  ref={reflectionRef}
                  name="reflection"
                  required
                  maxLength={MAX_REFLECTION_LENGTH}
                  placeholder={t('activity.reflection.placeholder')}
                  onChange={(event) => {
                    // Edits are not drafted: the sent version stays until the pupil saves.
                    if (canSubmit) localStorage.setItem(draftKey, event.currentTarget.value)
                    setReflectionLength(event.currentTarget.value.trim().length)
                  }}
                />
                <small
                  className={`reflection-count${reflectionShort ? '' : ' ok'}`}
                  aria-live="polite"
                >
                  {reflectionShort
                    ? t('activity.reflection.needMore', { count: reflectionShort })
                    : t('activity.reflection.enough', { count: reflectionLength })}
                </small>
                {canSubmit ? (
                  <small className="draft-note">{t('activity.draftNote')}</small>
                ) : (
                  <small className="draft-note">{t('activity.edit.note')}</small>
                )}
              </div>
              {errorKey ? (
                <p className="form-error" role="alert">
                  {t(errorKey)}
                </p>
              ) : null}
              {messageKey && <p className="form-success">{t(messageKey)}</p>}
              <div className="modal-actions">
                <button
                  className="btn outline"
                  type="button"
                  onClick={() => (editingPending ? cancelEdit() : dialogRef.current?.close())}
                >
                  {t('activity.cancel')}
                </button>
                <SubmitButton saving={saving} disabled={preparing} editing={editingPending} />
              </div>
            </form>
          )}
        </div>
      </dialog>
      <dialog
        className="activity-dialog"
        ref={removeDialogRef}
        onClick={(event) => {
          if (event.target === removeDialogRef.current) removeDialogRef.current.close()
        }}
      >
        <div className="modal-head">
          <div>
            <h2>{t('activity.confirmRemoveTitle')}</h2>
          </div>
          <button
            className="close"
            type="button"
            aria-label={t('activity.cancel')}
            onClick={() => removeDialogRef.current?.close()}
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
        <div className="modal-body">
          <p>{t('activity.confirmRemove')}</p>
          <div className="modal-actions">
            <button
              className="btn outline"
              type="button"
              onClick={() => removeDialogRef.current?.close()}
            >
              {t('activity.cancel')}
            </button>
            <button className="btn danger-solid" type="button" onClick={discardQueuedSubmission}>
              {t('activity.queued.remove')}
            </button>
          </div>
        </div>
      </dialog>
    </>
  )
}
