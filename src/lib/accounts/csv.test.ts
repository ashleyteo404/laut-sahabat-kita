import { describe, expect, it } from 'vitest'
import { MAX_STUDENTS_PER_BATCH } from '@/lib/accounts/credentials'
import { CSV_COLUMNS, parseStudentCsv, toCsv } from '@/lib/accounts/csv'

describe('parseStudentCsv', () => {
  it('reads a comma-separated class list', () => {
    const result = parseStudentCsv(
      'full_name,class,username,pin\nSiti Rahmawati,5A,siti.5a,482916\n',
    )
    expect(result.errors).toEqual([])
    expect(result.rows).toEqual([
      { fullName: 'Siti Rahmawati', grade: '5A', username: 'siti.5a', pin: '482916' },
    ])
  })

  it('reads semicolons, as saved by Excel with Indonesian regional settings', () => {
    const result = parseStudentCsv('full_name;class\r\nBudi Santoso;5\r\n')
    expect(result.rows).toEqual([{ fullName: 'Budi Santoso', grade: '5', username: '', pin: '' }])
  })

  it.each(['class', 'grade', 'kelas', 'Class'])('accepts %j as the class column', (header) => {
    expect(parseStudentCsv(`full_name,${header}\nSiti,5A\n`).rows[0].grade).toBe('5A')
  })

  it('ignores column order, header spacing and a byte-order mark', () => {
    const result = parseStudentCsv('﻿ PIN , Full Name\n482916,Wayan Putra\n')
    expect(result.rows).toEqual([
      { fullName: 'Wayan Putra', grade: '', username: '', pin: '482916' },
    ])
  })

  it('keeps commas and doubled quotes inside quoted fields', () => {
    const result = parseStudentCsv('full_name\n"Putra, ""Wayan"""\n')
    expect(result.rows[0].fullName).toBe('Putra, "Wayan"')
  })

  it('reports an empty file', () => {
    expect(parseStudentCsv('  \n ')).toEqual({ rows: [], errors: [{ key: 'accounts.csv.empty' }] })
  })

  it('requires a full_name column', () => {
    expect(parseStudentCsv('name,class\nSiti,5\n').errors).toEqual([
      { key: 'accounts.csv.missingColumn' },
    ])
  })

  it('reports an unclosed quote with its line', () => {
    expect(parseStudentCsv('full_name\nSiti\n"Budi\n').errors).toEqual([
      { key: 'accounts.csv.unclosedQuote', line: 3 },
    ])
  })

  it('keeps a row with a missing name but reports its line', () => {
    const result = parseStudentCsv('full_name,class\nSiti,5\n,6\n')
    expect(result.rows).toHaveLength(2)
    expect(result.errors).toEqual([{ key: 'accounts.csv.missingName', line: 3 }])
  })

  it('refuses more students than one batch allows', () => {
    const body = Array.from({ length: MAX_STUDENTS_PER_BATCH + 1 }, (_, i) => `Student ${i}`)
    expect(parseStudentCsv(['full_name', ...body].join('\n')).errors).toEqual([
      { key: 'accounts.csv.tooManyRows' },
    ])
  })
})

describe('toCsv', () => {
  it('writes a template that parses back to the same rows', () => {
    const written = toCsv(CSV_COLUMNS, [
      ['Putra, "Wayan"', '6', 'wayan.6b', '482915'],
      ['Siti', '', '', ''],
    ])
    expect(written.startsWith('﻿full_name,class,username,pin\r\n')).toBe(true)
    expect(parseStudentCsv(written).rows).toEqual([
      { fullName: 'Putra, "Wayan"', grade: '6', username: 'wayan.6b', pin: '482915' },
      { fullName: 'Siti', grade: '', username: '', pin: '' },
    ])
  })
})
