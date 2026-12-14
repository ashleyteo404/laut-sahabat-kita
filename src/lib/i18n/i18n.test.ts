import { describe, expect, it } from 'vitest'
import { localeFromAcceptLanguage, normalizeLocale } from '@/lib/i18n/config'
import { createTranslator, interpolate } from '@/lib/i18n/translator'

describe('interpolate', () => {
  it('fills named placeholders', () => {
    expect(interpolate('Accounts created ({count})', { count: 2 })).toBe('Accounts created (2)')
  })

  it('leaves unknown placeholders visible rather than dropping them', () => {
    expect(interpolate('Row {row}: {problem}', { row: 3 })).toBe('Row 3: {problem}')
  })

  it('is total: a missing template becomes an empty string (audit finding 8)', () => {
    expect(interpolate(undefined, { count: 1 })).toBe('')
  })
})

describe('createTranslator', () => {
  it('falls back to the key when the dictionary no longer has it', () => {
    const t = createTranslator({})
    expect(t('accounts.submit')).toBe('accounts.submit')
  })
})

describe('locale negotiation', () => {
  it.each([
    [null, 'id'],
    ['', 'id'],
    ['en-GB,en;q=0.9', 'en'],
    ['id-ID,id;q=0.9,en;q=0.8', 'id'],
    ['in-ID', 'id'],
    ['fr-FR,en;q=0.5', 'en'],
    ['en;q=0.2,id;q=0.8', 'id'],
    ['fr-FR,de;q=0.9', 'id'],
    ['*', 'id'],
    ['en;q=abc,id', 'id'],
  ])('maps Accept-Language %j to %j', (header, locale) => {
    expect(localeFromAcceptLanguage(header)).toBe(locale)
  })

  it('accepts only supported locales', () => {
    expect(normalizeLocale('en')).toBe('en')
    expect(normalizeLocale('id')).toBe('id')
    expect(normalizeLocale('__proto__')).toBeNull()
    expect(normalizeLocale('fr')).toBeNull()
  })
})
