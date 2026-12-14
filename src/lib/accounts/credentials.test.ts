import { describe, expect, it } from 'vitest'
import {
  isAcceptablePin,
  isValidUsername,
  normalizeFullName,
  normalizeUsername,
  parseGrade,
  studentEmailFor,
  studentFieldProblems,
  usernameBase,
} from '@/lib/accounts/credentials'

describe('parseGrade', () => {
  it.each([
    ['', null],
    ['   ', null],
    ['5', '5'],
    ['1', '1'],
    ['6', '6'],
    ['5A', '5A'],
    ['5a', '5A'],
    ['5 b', '5B'],
    ['  6  ', '6'],
  ])('accepts %j as %j', (input, grade) => {
    expect(parseGrade(input)).toEqual({ valid: true, grade })
  })

  it.each([
    ['I', '1'],
    ['II', '2'],
    ['III', '3'],
    ['IV', '4'],
    ['V', '5'],
    ['VI', '6'],
    ['v-a', '5A'],
    ['V A', '5A'],
    ['VIA', '6A'],
    ['IVA', '4A'],
    ['iii-c', '3C'],
    ['VI-I', '6I'],
  ])('reads the Roman numeral %j as %j', (input, grade) => {
    expect(parseGrade(input)).toEqual({ valid: true, grade })
  })

  it.each([
    ['Kelas V-A', '5A'],
    ['kelas 5', '5'],
    ['Grade 6B', '6B'],
  ])('ignores a leading "kelas" or "grade" in %j', (input, grade) => {
    expect(parseGrade(input)).toEqual({ valid: true, grade })
  })

  it.each(['0', '7', '12', '55', 'abc', '5AB', 'A', '5-', 'VII', 'VIII', 'IX', 'X', 'Kelas'])(
    'rejects %j',
    (input) => {
      expect(parseGrade(input)).toEqual({ valid: false })
    },
  )

  it('rejects input longer than the column allows', () => {
    expect(parseGrade('Kelas    V    A')).toEqual({ valid: true, grade: '5A' })
    expect(parseGrade('kelas 5 something')).toEqual({ valid: false })
  })
})

describe('isAcceptablePin', () => {
  it.each(['482916', '104729', '000123', '135790'])('accepts %j', (pin) => {
    expect(isAcceptablePin(pin)).toBe(true)
  })

  it.each([
    ['111111', 'all the same'],
    ['123456', 'ascending run'],
    ['987654', 'descending run'],
    ['12345', 'too short'],
    ['1234567', 'too long'],
    ['12a456', 'not all digits'],
    ['', 'empty'],
  ])('rejects %j (%s)', (pin) => {
    expect(isAcceptablePin(pin)).toBe(false)
  })
})

describe('usernames', () => {
  it('normalizes case and surrounding space', () => {
    expect(normalizeUsername('  Budi.5A ')).toBe('budi.5a')
  })

  it.each(['abc', 'budi.5a', 'wayan_putra', 'siti-482', '9lives'])('accepts %j', (name) => {
    expect(isValidUsername(name)).toBe(true)
  })

  it.each(['ab', '.budi', 'budi!', 'Budi', 'a'.repeat(33), 'budi putra'])('rejects %j', (name) => {
    expect(isValidUsername(name)).toBe(false)
  })

  it('maps a username to its reserved placeholder address', () => {
    expect(studentEmailFor(' Hello ')).toBe('hello@students.laut-sahabat-kita.invalid')
  })

  it.each([
    ['Siti Rahmawati', 'siti'],
    ['I Wayan Putra', 'wayan'],
    ['Ni Luh Ayu', 'luh'],
    ['Lalu Muhammad', 'lalu'],
    ['Désirée Ng', 'desiree'],
    ['!!!', 'siswa'],
  ])('suggests a readable base for %j', (fullName, base) => {
    expect(usernameBase(fullName)).toBe(base)
  })
})

describe('studentFieldProblems', () => {
  const blank = { fullName: '', grade: '', username: '', pin: '' }

  it('reports nothing for a valid row with generated username and PIN', () => {
    expect(studentFieldProblems({ ...blank, fullName: 'Test One', grade: '5a' })).toEqual({})
  })

  it('reports every invalid field at once', () => {
    expect(
      studentFieldProblems({ fullName: '  ', grade: '9', username: 'A!', pin: '123456' }),
    ).toEqual({
      fullName: 'action.accounts.nameRequired',
      grade: 'action.accounts.gradeInvalid',
      username: 'action.accounts.usernameInvalid',
      pin: 'action.accounts.pinInvalid',
    })
  })

  it('rejects an over-long name after collapsing spaces', () => {
    expect(studentFieldProblems({ ...blank, fullName: 'x'.repeat(81) }).fullName).toBe(
      'action.accounts.nameTooLong',
    )
    expect(normalizeFullName('  Siti    Rahmawati ')).toBe('Siti Rahmawati')
  })
})
