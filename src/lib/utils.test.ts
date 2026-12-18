import { describe, expect, it } from 'vitest'
import { formatDate, formatFileSize, formatLongDate, todayInLombok } from '@/lib/utils'

describe('formatFileSize', () => {
  it('rounds small files to whole kilobytes, never showing 0 KB', () => {
    expect(formatFileSize(0, 'en')).toBe('1 KB')
    expect(formatFileSize(300, 'en')).toBe('1 KB')
    expect(formatFileSize(512 * 1024, 'en')).toBe('512 KB')
  })

  it('shows one decimal place from 1 MB up', () => {
    expect(formatFileSize(1024 * 1024, 'en')).toBe('1 MB')
    expect(formatFileSize(2.5 * 1024 * 1024, 'en')).toBe('2.5 MB')
  })

  it('uses the reader’s decimal separator', () => {
    expect(formatFileSize(2.5 * 1024 * 1024, 'id')).toBe('2,5 MB')
  })
})

describe('Lombok dates', () => {
  // 23:30 UTC on 16 December is 07:30 on 17 December in Lombok (UTC+8).
  const earlyMorning = new Date('2026-12-16T23:30:00Z')

  it('gives the Lombok date, not the UTC one', () => {
    expect(todayInLombok(earlyMorning)).toBe('2026-12-17')
  })

  it('formats dates in Lombok time', () => {
    expect(formatDate(earlyMorning, 'en')).toBe('17 Dec 2026')
    expect(formatLongDate(earlyMorning, 'en')).toContain('Thursday')
  })
})
