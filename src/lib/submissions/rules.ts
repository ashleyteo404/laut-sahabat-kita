/**
 * Submission rules shared by the activity form and the upload endpoint, so the two cannot drift
 * apart. The database repeats the reflection minimum and photo count in `enforce_submission_state`.
 */
export const MIN_REFLECTION_LENGTH = 100
export const MAX_REFLECTION_LENGTH = 2000
export const MAX_PHOTOS = 5
/** Per photo, after on-device shrinking. Matches the `evidence` bucket's file size limit. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

export type PhotoProblem = 'action.submission.photoTooLarge' | 'action.submission.photoWrongType'

export function photoProblem(photo: { size: number; type: string }): PhotoProblem | null {
  if (photo.size > MAX_PHOTO_BYTES) return 'action.submission.photoTooLarge'
  if (!(PHOTO_TYPES as readonly string[]).includes(photo.type)) {
    return 'action.submission.photoWrongType'
  }
  return null
}

/**
 * Multipart uploads send every line break as CRLF, so a reflection that fitted the textarea arrives
 * one character longer per line. Normalising first makes the server count what the pupil saw.
 */
export function normalizeReflection<T>(value: T): T | string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : value
}

export type ReflectionProblem =
  'action.submission.reflectionTooShort' | 'action.submission.reflectionTooLong'

/** Length is counted after trimming, as the database does. */
export function reflectionProblem(reflection: string): ReflectionProblem | null {
  const length = reflection.trim().length
  if (length < MIN_REFLECTION_LENGTH) return 'action.submission.reflectionTooShort'
  if (length > MAX_REFLECTION_LENGTH) return 'action.submission.reflectionTooLong'
  return null
}

/** A submission's photos. Rows saved before `evidence_paths` existed have only `evidence_path`. */
export function evidencePathsOf(row: {
  evidence_path: string | null
  evidence_paths?: string[] | null
}): string[] {
  if (row.evidence_paths?.length) return row.evidence_paths
  return row.evidence_path ? [row.evidence_path] : []
}
