import 'server-only'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { enSource, type ActionMessageKey } from '@/lib/i18n/dictionaries/en'
import { createClient } from '@/lib/supabase/server'
import {
  MAX_PHOTOS,
  MAX_REFLECTION_LENGTH,
  MIN_REFLECTION_LENGTH,
  evidencePathsOf,
  normalizeReflection,
  photoProblem,
} from '@/lib/submissions/rules'

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** The non-empty files sent under `photo`. */
function photosIn(formData: FormData): File[] {
  return formData
    .getAll('photo')
    .filter((entry): entry is File => entry instanceof File && entry.size > 0)
}

const submissionSchema = z.object({
  activityId: z.string().min(1),
  clientSubmissionId: z.uuid(),
  studentId: z.uuid(),
  reflection: z.string().trim().min(MIN_REFLECTION_LENGTH).max(MAX_REFLECTION_LENGTH),
})

export interface SubmissionProcessingResult {
  ok: boolean
  status: number
  /** The queue stores this and renders it later, so the reader's language wins, not the uploader's. */
  messageKey: ActionMessageKey
  /** English fallback for the service worker, logs, and any non-UI consumer. */
  message: string
}

function outcome(
  ok: boolean,
  status: number,
  messageKey: ActionMessageKey,
): SubmissionProcessingResult {
  return { ok, status, messageKey, message: enSource[messageKey] }
}

function failure(status: number, messageKey: ActionMessageKey): SubmissionProcessingResult {
  return outcome(false, status, messageKey)
}

function isDuplicateStorageObject(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const record = error as { message?: string; statusCode?: string | number }
  return Number(record.statusCode) === 409 || /already exists|duplicate/i.test(record.message ?? '')
}

export async function processActivitySubmission(
  formData: FormData,
): Promise<SubmissionProcessingResult> {
  const parsed = submissionSchema.safeParse({
    activityId: formData.get('activityId'),
    clientSubmissionId: formData.get('clientSubmissionId'),
    studentId: formData.get('studentId'),
    reflection: normalizeReflection(formData.get('reflection')),
  })

  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return failure(
      400,
      issue?.path[0] !== 'reflection'
        ? 'action.submission.invalid'
        : issue.code === 'too_big'
          ? 'action.submission.reflectionTooLong'
          : 'action.submission.reflectionTooShort',
    )
  }

  const supabase = await createClient()
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims()
  const authenticatedStudentId = claimsData?.claims?.sub
  if (claimsError || !authenticatedStudentId) {
    return failure(401, 'action.submission.signInAgain')
  }
  if (authenticatedStudentId !== parsed.data.studentId) {
    return failure(403, 'action.submission.wrongAccount')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', authenticatedStudentId)
    .single()
  if (!profile || profile.role !== 'student') {
    return failure(403, 'action.submission.studentsOnly')
  }

  const { data: activity, error: activityError } = await supabase
    .from('activities')
    .select('id, mode')
    .eq('id', parsed.data.activityId)
    .eq('published', true)
    .single()
  if (activityError || !activity) return failure(404, 'action.submission.activityNotFound')

  const { data: existing, error: existingError } = await supabase
    .from('submissions')
    .select('id, status')
    .eq('student_id', authenticatedStudentId)
    .eq('client_submission_id', parsed.data.clientSubmissionId)
    .maybeSingle()

  if (existingError) {
    return failure(
      500,
      existingError.code === '42703' || existingError.code === 'PGRST204'
        ? 'action.submission.migrationRequired'
        : 'action.submission.lookupFailed',
    )
  }
  if (existing) {
    return outcome(
      true,
      200,
      existing.status === 'pending'
        ? 'action.submission.alreadySent'
        : 'action.submission.alreadyUploaded',
    )
  }

  const { data: activeSubmission, error: activeError } = await supabase
    .from('submissions')
    .select('id')
    .eq('student_id', authenticatedStudentId)
    .eq('activity_id', activity.id)
    .in('status', ['pending', 'approved'])
    .limit(1)
    .maybeSingle()
  if (activeError) return failure(500, 'action.submission.lookupFailed')
  if (activeSubmission) {
    return outcome(true, 200, 'action.submission.alreadySubmitted')
  }

  const photos = photosIn(formData)
  if (activity.mode === 'field' && photos.length === 0) {
    return failure(400, 'action.submission.photoRequired')
  }
  if (photos.length > MAX_PHOTOS) return failure(400, 'action.submission.tooManyPhotos')
  for (const photo of photos) {
    const problem = photoProblem(photo)
    if (problem) return failure(400, problem)
  }

  // Paths are fixed by the client submission ID, so a retried upload lands on the same objects.
  const evidencePaths = photos.map(
    (photo, index) =>
      `${authenticatedStudentId}/${parsed.data.clientSubmissionId}-${index + 1}.${EXTENSION_BY_TYPE[photo.type] ?? 'jpg'}`,
  )
  /** Objects this attempt created, removed again if the submission cannot be saved. */
  const uploadedPaths: string[] = []
  async function removeUploaded() {
    if (uploadedPaths.length) await supabase.storage.from('evidence').remove(uploadedPaths)
  }

  for (const [index, photo] of photos.entries()) {
    const { error: uploadError } = await supabase.storage
      .from('evidence')
      .upload(evidencePaths[index], photo, {
        contentType: photo.type,
        cacheControl: '3600',
        upsert: false,
      })
    if (uploadError && !isDuplicateStorageObject(uploadError)) {
      await removeUploaded()
      return failure(502, 'action.submission.uploadFailed')
    }
    if (!uploadError) uploadedPaths.push(evidencePaths[index])
  }

  const { error: insertError } = await supabase.from('submissions').insert({
    student_id: authenticatedStudentId,
    activity_id: activity.id,
    client_submission_id: parsed.data.clientSubmissionId,
    reflection: parsed.data.reflection,
    evidence_paths: evidencePaths,
  })

  if (insertError) {
    const { data: completedRetry } = await supabase
      .from('submissions')
      .select('id')
      .eq('student_id', authenticatedStudentId)
      .eq('client_submission_id', parsed.data.clientSubmissionId)
      .maybeSingle()
    if (completedRetry) {
      return outcome(true, 200, 'action.submission.uploaded')
    }
    const { data: completedElsewhere } = await supabase
      .from('submissions')
      .select('id')
      .eq('student_id', authenticatedStudentId)
      .eq('activity_id', activity.id)
      .in('status', ['pending', 'approved'])
      .limit(1)
      .maybeSingle()
    await removeUploaded()
    if (completedElsewhere) return outcome(true, 200, 'action.submission.alreadySubmitted')
    return failure(409, 'action.submission.saveFailed')
  }

  revalidatePath('/dashboard')
  revalidatePath('/explore')
  revalidatePath('/journal')
  revalidatePath('/badges')
  revalidatePath('/review')
  // Every activity now waits for a teacher, online ones included.
  return outcome(true, 200, 'action.submission.sentForReview')
}

const editSchema = z.object({
  submissionId: z.uuid(),
  editId: z.uuid(),
  studentId: z.uuid(),
  reflection: z.string().trim().min(MIN_REFLECTION_LENGTH).max(MAX_REFLECTION_LENGTH),
})

/**
 * A pupil's edit to their own work while it waits for review: new reflection text, the photos they
 * kept (sent back as `keep` paths) and any new ones (`photo` files). It arrives through the offline
 * queue like new work; the database function refuses it if a teacher has reviewed the work since.
 */
export async function processSubmissionEdit(
  formData: FormData,
): Promise<SubmissionProcessingResult> {
  const parsed = editSchema.safeParse({
    submissionId: formData.get('submissionId'),
    editId: formData.get('editId'),
    studentId: formData.get('studentId'),
    reflection: normalizeReflection(formData.get('reflection')),
  })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return failure(
      400,
      issue?.path[0] !== 'reflection'
        ? 'action.submission.invalid'
        : issue.code === 'too_big'
          ? 'action.submission.reflectionTooLong'
          : 'action.submission.reflectionTooShort',
    )
  }

  const supabase = await createClient()
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims()
  const studentId = claimsData?.claims?.sub
  if (claimsError || !studentId) return failure(401, 'action.submission.signInAgain')
  // Another pupil signed in on a shared device: keep the edit queued for its owner.
  if (studentId !== parsed.data.studentId) return failure(403, 'action.submission.wrongAccount')

  const { data: row } = await supabase
    .from('submissions')
    .select(
      'id, student_id, client_submission_id, activity_id, status, evidence_path, evidence_paths',
    )
    .eq('id', parsed.data.submissionId)
    .eq('student_id', studentId)
    .maybeSingle()
  if (!row) return failure(404, 'action.submission.invalid')
  if (row.status !== 'pending') return failure(409, 'action.submission.alreadyReviewed')

  // Only photos this submission already has can be kept; anything else in `keep` is ignored.
  const current = evidencePathsOf(row)
  const kept = formData
    .getAll('keep')
    .filter((path): path is string => typeof path === 'string' && current.includes(path))
  const photos = photosIn(formData)
  if (kept.length + photos.length > MAX_PHOTOS) {
    return failure(400, 'action.submission.tooManyPhotos')
  }
  for (const photo of photos) {
    const problem = photoProblem(photo)
    if (problem) return failure(400, problem)
  }
  const { data: activity } = await supabase
    .from('activities')
    .select('mode')
    .eq('id', row.activity_id)
    .single()
  if (activity?.mode === 'field' && kept.length + photos.length === 0) {
    return failure(400, 'action.submission.photoRequired')
  }

  // Named by the edit's own ID, so a retry after a lost response lands on the same objects.
  const newPaths = photos.map(
    (photo, index) =>
      `${studentId}/${row.client_submission_id}-${parsed.data.editId}-${index + 1}.${EXTENSION_BY_TYPE[photo.type] ?? 'jpg'}`,
  )
  /** Objects this attempt created, removed again if the edit cannot be saved. */
  const uploaded: string[] = []
  for (const [index, photo] of photos.entries()) {
    const { error } = await supabase.storage.from('evidence').upload(newPaths[index], photo, {
      contentType: photo.type,
      cacheControl: '3600',
      upsert: false,
    })
    if (error && !isDuplicateStorageObject(error)) {
      if (uploaded.length) await supabase.storage.from('evidence').remove(uploaded)
      return failure(502, 'action.submission.uploadFailed')
    }
    if (!error) uploaded.push(newPaths[index])
  }

  const { data: dropped, error } = await supabase.rpc('edit_pending_submission', {
    p_submission_id: row.id,
    p_reflection: parsed.data.reflection,
    p_evidence_paths: [...kept, ...newPaths],
  })
  if (error) {
    if (uploaded.length) await supabase.storage.from('evidence').remove(uploaded)
    if (error.code === 'LSK01') return failure(409, 'action.submission.alreadyReviewed')
    return failure(500, 'action.submission.editFailed')
  }

  // The edit is saved; a photo that fails to delete only costs storage, so it is not an error.
  const droppedPaths = Array.isArray(dropped) ? (dropped as string[]) : []
  if (droppedPaths.length) await supabase.storage.from('evidence').remove(droppedPaths)

  revalidatePath('/dashboard')
  revalidatePath('/explore')
  revalidatePath('/journal')
  revalidatePath('/review')
  return outcome(true, 200, 'action.submission.edited')
}
