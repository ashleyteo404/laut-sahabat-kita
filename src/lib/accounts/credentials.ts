/**
 * Rules for student sign-in credentials, shared by the browser (form and CSV checks) and the server
 * (the authoritative checks). Contains no randomness and no secrets, so it is safe to import anywhere.
 */

/** Must match the `profiles_username_format` constraint in `supabase/schema.sql`. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/

/**
 * `.invalid` is reserved (RFC 2606) and can never receive mail. Supabase Auth requires an email, so a
 * student's login address is derived from the username instead of being stored or looked up.
 */
export const STUDENT_EMAIL_DOMAIN = 'students.laut-sahabat-kita.invalid'

export const MAX_STUDENTS_PER_BATCH = 60
export const MAX_FULL_NAME_LENGTH = 80
export const MAX_GRADE_LENGTH = 10

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase()
}

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value)
}

/** Deterministic, so signing in needs no lookup: anonymous visitors cannot read profiles. */
export function studentEmailFor(username: string): string {
  return `${normalizeUsername(username)}@${STUDENT_EMAIL_DOMAIN}`
}

/**
 * The readable part of a suggested username: the first name with accents removed, lowercased and
 * reduced to letters and digits. The caller appends random digits.
 *
 * Balinese and Sasak names often open with a short title word ("I Wayan", "Ni Luh", "Lalu"), so the
 * first word of at least three letters is preferred over a literal first word.
 */
export function usernameBase(fullName: string): string {
  const words = fullName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, '').slice(0, 24))
    .filter(Boolean)
  return words.find((word) => word.length >= 3) ?? words.find((word) => word.length >= 2) ?? 'siswa'
}

/**
 * Primary-school (SD) grades 1–6, optionally followed by a parallel-class letter. Indonesian schools
 * often write grades in Roman numerals ("Kelas V-A"), so those are accepted too. The alternation is
 * ordered longest first, so "VI" is grade 6 rather than grade 5 class I.
 */
const GRADE_PATTERN = /^(?:(?:KELAS|GRADE)\s*)?([1-6]|VI|IV|V|III|II|I)(?:([\s.\-/]*)([A-Z]))?$/
const ROMAN_GRADES: Record<string, string> = { I: '1', II: '2', III: '3', IV: '4', V: '5', VI: '6' }

export type GradeResult = { valid: true; grade: string | null } | { valid: false }

/** Blank is valid (grade is optional). Valid input returns the stored form: "5" or "5A". */
export function parseGrade(input: string): GradeResult {
  const value = input.trim().toUpperCase().replace(/\s+/g, ' ')
  if (!value) return { valid: true, grade: null }
  if (value.length > MAX_GRADE_LENGTH) return { valid: false }

  const match = GRADE_PATTERN.exec(value)
  if (!match) return { valid: false }
  const [, number, separator, letter] = match
  // "VII" or "VIII" are grades 7 and 8, not grade 6 class I: a Roman numeral runs straight on.
  if (number in ROMAN_GRADES && !separator && letter && 'IVX'.includes(letter)) {
    return { valid: false }
  }
  return { valid: true, grade: `${ROMAN_GRADES[number] ?? number}${letter ?? ''}` }
}

export type StudentField = 'fullName' | 'grade' | 'username' | 'pin'

/** In display order, which is also the order the server reports a row's first problem in. */
export const STUDENT_FIELDS: readonly StudentField[] = ['fullName', 'grade', 'username', 'pin']

export type StudentFieldProblem =
  | 'action.accounts.nameRequired'
  | 'action.accounts.nameTooLong'
  | 'action.accounts.gradeInvalid'
  | 'action.accounts.usernameInvalid'
  | 'action.accounts.pinInvalid'

export function normalizeFullName(input: string): string {
  return input.trim().replace(/\s+/g, ' ')
}

/**
 * The per-field rules for one student row, shared by the form (as the teacher types) and the
 * server (authoritative). Blank username and PIN are valid: they are generated. A fully blank row
 * is the caller's concern; it is skipped rather than reported.
 */
export function studentFieldProblems(row: {
  fullName: string
  grade: string
  username: string
  pin: string
}): Partial<Record<StudentField, StudentFieldProblem>> {
  const problems: Partial<Record<StudentField, StudentFieldProblem>> = {}
  const fullName = normalizeFullName(row.fullName)
  const username = normalizeUsername(row.username)
  const pin = row.pin.trim()

  if (!fullName) problems.fullName = 'action.accounts.nameRequired'
  else if (fullName.length > MAX_FULL_NAME_LENGTH) problems.fullName = 'action.accounts.nameTooLong'
  if (!parseGrade(row.grade).valid) problems.grade = 'action.accounts.gradeInvalid'
  if (username && !isValidUsername(username)) problems.username = 'action.accounts.usernameInvalid'
  if (pin && !isAcceptablePin(pin)) problems.pin = 'action.accounts.pinInvalid'
  return problems
}

/** Six digits, not all the same and not a straight run such as 123456 or 987654. */
export function isAcceptablePin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return false
  if (/^(\d)\1{5}$/.test(pin)) return false

  const steps = new Set<number>()
  for (let index = 1; index < pin.length; index += 1) {
    steps.add(Number(pin[index]) - Number(pin[index - 1]))
  }
  return !(steps.size === 1 && (steps.has(1) || steps.has(-1)))
}
