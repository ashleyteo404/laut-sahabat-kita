import { describe, expect, it } from 'vitest'
import { formatFileSize } from '@/lib/utils'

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
