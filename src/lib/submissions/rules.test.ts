import { describe, expect, it } from 'vitest'
import {
  evidencePathsOf,
  MAX_PHOTO_BYTES,
  MAX_REFLECTION_LENGTH,
  MIN_REFLECTION_LENGTH,
  normalizeReflection,
  photoProblem,
  reflectionProblem,
} from '@/lib/submissions/rules'

describe('normalizeReflection', () => {
  it('counts each uploaded CRLF line break as one character, as the textarea did', () => {
    const typed = `${'a'.repeat(MAX_REFLECTION_LENGTH - 8)}${'\n'.repeat(8)}`
    const uploaded = typed.replace(/\n/g, '\r\n')
    expect(uploaded.length).toBe(MAX_REFLECTION_LENGTH + 8)
    expect(normalizeReflection(uploaded)).toBe(typed)
  })

  it('turns lone carriage returns into line feeds', () => {
    expect(normalizeReflection('one\rtwo')).toBe('one\ntwo')
  })

  it('passes non-text values through for the schema to reject', () => {
    expect(normalizeReflection(null)).toBeNull()
  })
})

describe('reflectionProblem', () => {
  it('needs the minimum after trimming', () => {
    expect(reflectionProblem('a'.repeat(MIN_REFLECTION_LENGTH - 1))).toBe(
      'action.submission.reflectionTooShort',
    )
    expect(reflectionProblem(`  ${'a'.repeat(MIN_REFLECTION_LENGTH - 1)}  `)).toBe(
      'action.submission.reflectionTooShort',
    )
    expect(reflectionProblem('a'.repeat(MIN_REFLECTION_LENGTH))).toBeNull()
  })

  it('refuses text over the maximum', () => {
    expect(reflectionProblem('a'.repeat(MAX_REFLECTION_LENGTH))).toBeNull()
    expect(reflectionProblem('a'.repeat(MAX_REFLECTION_LENGTH + 1))).toBe(
      'action.submission.reflectionTooLong',
    )
  })
})

describe('photoProblem', () => {
  it('accepts JPEG, PNG and WebP up to the size limit', () => {
    expect(photoProblem({ size: MAX_PHOTO_BYTES, type: 'image/jpeg' })).toBeNull()
    expect(photoProblem({ size: 10, type: 'image/png' })).toBeNull()
    expect(photoProblem({ size: 10, type: 'image/webp' })).toBeNull()
  })

  it('refuses large or other files', () => {
    expect(photoProblem({ size: MAX_PHOTO_BYTES + 1, type: 'image/jpeg' })).toBe(
      'action.submission.photoTooLarge',
    )
    expect(photoProblem({ size: 10, type: 'image/heic' })).toBe('action.submission.photoWrongType')
    expect(photoProblem({ size: 10, type: 'video/mp4' })).toBe('action.submission.photoWrongType')
  })
})

describe('evidencePathsOf', () => {
  it('prefers the photo list', () => {
    expect(evidencePathsOf({ evidence_path: 'a', evidence_paths: ['a', 'b'] })).toEqual(['a', 'b'])
  })

  it('falls back to the single path of older rows', () => {
    expect(evidencePathsOf({ evidence_path: 'a', evidence_paths: [] })).toEqual(['a'])
    expect(evidencePathsOf({ evidence_path: 'a' })).toEqual(['a'])
  })

  it('is empty when there are no photos', () => {
    expect(evidencePathsOf({ evidence_path: null, evidence_paths: null })).toEqual([])
  })
})
