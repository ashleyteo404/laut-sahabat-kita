'use client'

import { Download, Printer, Upload, UserPlus, X } from 'lucide-react'
import {
  type ChangeEvent,
  type FormEvent,
  Fragment,
  type ReactNode,
  useActionState,
  useRef,
  useState,
} from 'react'
import { useFormStatus } from 'react-dom'
import { createStudentsAction } from '@/app/actions/accounts'
import {
  MAX_FULL_NAME_LENGTH,
  MAX_GRADE_LENGTH,
  normalizeUsername,
  STUDENT_FIELDS,
  studentFieldProblems,
  type StudentField,
  type StudentFieldProblem,
} from '@/lib/accounts/credentials'
import {
  CSV_COLUMNS,
  parseStudentCsv,
  toCsv,
  type CsvError,
  type StudentRowInput,
} from '@/lib/accounts/csv'
import { useActionMessage, useT } from '@/lib/i18n/client'
import type { ActionMessageKey } from '@/lib/i18n/dictionaries/en'
import type { CreateStudentsState } from '@/lib/types'

interface EditableRow extends StudentRowInput {
  key: number
}

type CsvProblem = CsvError | { key: 'accounts.csv.unreadable'; line?: undefined }

type RowFieldProblems = Partial<
  Record<StudentField, StudentFieldProblem | 'action.accounts.usernameDuplicate'>
>

const INITIAL_ROW_COUNT = 3

const EXAMPLE_ROWS = [
  ['Siti Rahmawati', '5', '', ''],
  ['Budi Santoso', '5A', 'budi.5a', ''],
  ['Wayan Putra', '6', 'wayan.6b', '482915'],
]

const initialState: CreateStudentsState = {
  status: 'idle',
  created: [],
  problems: [],
  completed: false,
}

function blankRows(count: number, firstKey: number): EditableRow[] {
  return Array.from({ length: count }, (_, index) => ({
    key: firstKey + index,
    fullName: '',
    grade: '',
    username: '',
    pin: '',
  }))
}

function isBlankRow(row: StudentRowInput) {
  return !row.fullName.trim() && !row.grade.trim() && !row.username.trim() && !row.pin.trim()
}

/** The same per-field rules the server applies, plus duplicates within the list. */
function checkRows(rows: EditableRow[]): Map<number, RowFieldProblems> {
  const chosen = new Map<string, number>()
  for (const row of rows) {
    const username = normalizeUsername(row.username)
    if (username && !isBlankRow(row)) chosen.set(username, (chosen.get(username) ?? 0) + 1)
  }

  const result = new Map<number, RowFieldProblems>()
  for (const row of rows) {
    if (isBlankRow(row)) continue
    const problems: RowFieldProblems = studentFieldProblems(row)
    if (!problems.username && (chosen.get(normalizeUsername(row.username)) ?? 0) > 1) {
      problems.username = 'action.accounts.usernameDuplicate'
    }
    if (Object.keys(problems).length > 0) result.set(row.key, problems)
  }
  return result
}

function inputId(field: StudentField, rowKey: number) {
  return `student-${field}-${rowKey}`
}

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function RequiredMark() {
  return (
    <span className="required-mark" aria-hidden="true">
      *
    </span>
  )
}

/** Icon-only button; the label is both its accessible name and its hover/focus tooltip. */
function IconAction({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      className="icon-btn has-tooltip"
      type="button"
      aria-label={label}
      data-tooltip={label}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function SubmitButton() {
  const { pending } = useFormStatus()
  const t = useT()
  return (
    <button className="btn" type="submit" disabled={pending}>
      {pending ? t('accounts.submitPending') : t('accounts.submit')}
    </button>
  )
}

export function AddStudentsForm({
  role,
  schools,
  schoolName,
  maxRows,
}: {
  role: 'teacher' | 'jari_admin'
  schools: { id: string; name: string }[]
  schoolName: string | null
  maxRows: number
}) {
  const t = useT()
  const actionMessage = useActionMessage()
  const nextKey = useRef(INITIAL_ROW_COUNT)
  const csvDialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<EditableRow[]>(() => blankRows(INITIAL_ROW_COUNT, 0))
  const [schoolId, setSchoolId] = useState('')
  const [csvProblems, setCsvProblems] = useState<CsvProblem[]>([])
  const [csvLoaded, setCsvLoaded] = useState<{ count: number; file: string } | null>(null)
  // Field checks show once a field is left, or for every field after a submit attempt or CSV load.
  const [touched, setTouched] = useState<Set<string>>(() => new Set())
  const [showAllChecks, setShowAllChecks] = useState(false)
  const [state, formAction] = useActionState(createStudentsAction, initialState)
  // Tracked by identity rather than copied into state, so no effect is needed to react to results.
  const [dismissedState, setDismissedState] = useState<CreateStudentsState | null>(null)
  const [editedSinceState, setEditedSinceState] = useState<CreateStudentsState | null>(null)

  const showResults = state.completed && state !== dismissedState
  const showValidation = state.status === 'error' && !state.completed && state !== editedSinceState
  const serverProblems = new Map(
    showValidation ? state.problems.map((problem) => [problem.row, problem]) : [],
  )
  const clientProblems = checkRows(rows)

  function visibleProblems(row: EditableRow): RowFieldProblems {
    const problems = clientProblems.get(row.key) ?? {}
    if (showAllChecks) return problems
    return Object.fromEntries(
      Object.entries(problems).filter(([field]) => touched.has(`${row.key}:${field}`)),
    )
  }

  function takeKey() {
    const key = nextKey.current
    nextKey.current += 1
    return key
  }

  function updateRow(key: number, field: keyof StudentRowInput, value: string) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, [field]: value } : row)))
    setEditedSinceState(state)
  }

  function touch(key: number, field: StudentField) {
    setTouched((current) => {
      const id = `${key}:${field}`
      return current.has(id) ? current : new Set(current).add(id)
    })
  }

  function addRow() {
    setRows((current) =>
      current.length >= maxRows ? current : [...current, ...blankRows(1, takeKey())],
    )
  }

  function removeRow(key: number) {
    setRows((current) =>
      current.length === 1 ? current : current.filter((row) => row.key !== key),
    )
    setEditedSinceState(state)
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const firstInvalid = rows.find((row) => clientProblems.has(row.key))
    if (!firstInvalid) return

    // Nothing is sent while a row breaks a rule the server would reject anyway.
    event.preventDefault()
    setShowAllChecks(true)
    const problems = clientProblems.get(firstInvalid.key) ?? {}
    const field = STUDENT_FIELDS.find((candidate) => problems[candidate])
    if (field) document.getElementById(inputId(field, firstInvalid.key))?.focus()
  }

  async function handleCsv(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    let text: string
    try {
      text = await file.text()
    } catch {
      setCsvProblems([{ key: 'accounts.csv.unreadable' }])
      setCsvLoaded(null)
      return
    }

    const result = parseStudentCsv(text)
    setCsvProblems(result.errors)
    if (result.rows.length > 0) {
      setRows(result.rows.map((row) => ({ ...row, key: takeKey() })))
      setCsvLoaded({ count: result.rows.length, file: file.name })
      setEditedSinceState(state)
      // Loaded rows are reviewed in the table, so every problem in them is shown straight away.
      setShowAllChecks(true)
      csvDialog.current?.close()
    } else {
      setCsvLoaded(null)
    }
  }

  function csvProblemText(problem: CsvProblem) {
    switch (problem.key) {
      case 'accounts.csv.empty':
        return t('accounts.csv.empty')
      case 'accounts.csv.missingColumn':
        return t('accounts.csv.missingColumn')
      case 'accounts.csv.missingName':
        return t('accounts.csv.missingName', { line: problem.line ?? 0 })
      case 'accounts.csv.tooManyRows':
        return t('accounts.csv.tooManyRows', { max: maxRows })
      case 'accounts.csv.unclosedQuote':
        return t('accounts.csv.unclosedQuote', { line: problem.line ?? 0 })
      case 'accounts.csv.unreadable':
        return t('accounts.csv.unreadable')
    }
  }

  function csvProblemList() {
    return (
      <ul className="csv-problems" role="alert">
        {csvProblems.map((problem, index) => (
          <li key={`${problem.key}-${problem.line ?? index}`} className="form-error">
            {csvProblemText(problem)}
          </li>
        ))}
      </ul>
    )
  }

  function startOver() {
    const failedRows = new Set(state.problems.map((problem) => problem.row))
    const retry = rows.filter((_, index) => failedRows.has(index + 1))
    setRows(retry.length > 0 ? retry : blankRows(INITIAL_ROW_COUNT, takeKey() + 1))
    nextKey.current += INITIAL_ROW_COUNT + 1
    setDismissedState(state)
    setEditedSinceState(state)
    setCsvLoaded(null)
    setCsvProblems([])
    setTouched(new Set())
    setShowAllChecks(false)
  }

  if (showResults) {
    const downloadCredentials = () =>
      downloadCsv(
        `student-accounts-${new Date().toISOString().slice(0, 10)}.csv`,
        toCsv(
          CSV_COLUMNS,
          state.created.map((student) => [
            student.fullName,
            student.grade ?? '',
            student.username,
            student.pin,
          ]),
        ),
      )

    return (
      <section className="panel results-panel">
        <div className="panel-head">
          <h3>{t('accounts.results.heading', { count: state.created.length })}</h3>
          <div className="row-action-buttons no-print">
            {state.created.length > 0 ? (
              <>
                <IconAction label={t('accounts.results.print')} onClick={() => window.print()}>
                  <Printer aria-hidden="true" size={16} />
                </IconAction>
                <IconAction label={t('accounts.results.download')} onClick={downloadCredentials}>
                  <Download aria-hidden="true" size={16} />
                </IconAction>
              </>
            ) : null}
            <IconAction label={t('accounts.results.addMore')} onClick={startOver}>
              <UserPlus aria-hidden="true" size={16} />
            </IconAction>
          </div>
        </div>

        {state.created.length > 0 ? (
          <>
            <p className="results-warning" role="note">
              {t('accounts.results.warning')}
            </p>
            <p className="muted">{t('accounts.results.signInHint')}</p>
            <div className="table-scroll">
              <table className="student-table credentials-table">
                <thead>
                  <tr>
                    <th>{t('accounts.col.fullName')}</th>
                    <th>{t('accounts.col.grade')}</th>
                    <th>{t('accounts.col.username')}</th>
                    <th>{t('accounts.col.pin')}</th>
                  </tr>
                </thead>
                <tbody>
                  {state.created.map((student) => (
                    <tr key={student.username}>
                      <td>{student.fullName}</td>
                      <td>{student.grade ?? '—'}</td>
                      <td className="credential">{student.username}</td>
                      <td className="credential">{student.pin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {state.problems.length > 0 ? (
          <div className="section">
            <h4>{t('accounts.results.failedHeading', { count: state.problems.length })}</h4>
            <div className="table-scroll">
              <table className="student-table">
                <thead>
                  <tr>
                    <th>{t('accounts.col.row')}</th>
                    <th>{t('accounts.col.fullName')}</th>
                    <th>{t('accounts.results.problem')}</th>
                  </tr>
                </thead>
                <tbody>
                  {state.problems.map((problem) => (
                    <tr key={problem.row}>
                      <td>{problem.row}</td>
                      <td>{problem.fullName}</td>
                      <td className="form-error">{actionMessage(problem.messageKey)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>
    )
  }

  return (
    <>
      <form action={formAction} onSubmit={handleSubmit} className="add-students">
        <input
          type="hidden"
          name="rows"
          value={JSON.stringify(
            rows.map((row) => ({
              fullName: row.fullName,
              grade: row.grade,
              username: row.username,
              pin: row.pin,
            })),
          )}
        />

        {role === 'jari_admin' ? (
          <div className="field school-field">
            <label htmlFor="school-id">
              {t('accounts.schoolLabel')}
              <RequiredMark />
            </label>
            <select
              id="school-id"
              name="schoolId"
              required
              value={schoolId}
              onChange={(event) => setSchoolId(event.currentTarget.value)}
            >
              <option value="">{t('accounts.schoolPlaceholder')}</option>
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="muted">{t('accounts.schoolFixed', { school: schoolName ?? '—' })}</p>
        )}

        <section className="panel section">
          <div className="panel-head">
            <h3>{t('accounts.manualHeading')}</h3>
            <span className="eyebrow">{t('accounts.rowLimit', { max: maxRows })}</span>
          </div>
          <p className="muted">{t('accounts.manualIntro')}</p>
          <div className="table-scroll">
            <table className="student-table row-editor">
              <thead>
                <tr>
                  <th>{t('accounts.col.row')}</th>
                  <th>
                    {t('accounts.col.fullName')}
                    <RequiredMark />
                  </th>
                  <th>{t('accounts.col.grade')}</th>
                  <th>{t('accounts.col.username')}</th>
                  <th>{t('accounts.col.pin')}</th>
                  <th aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const rowNumber = index + 1
                  const fieldProblems = visibleProblems(row)
                  const serverProblem = serverProblems.get(rowNumber)
                  const messages = [
                    ...new Set<ActionMessageKey>([
                      ...STUDENT_FIELDS.flatMap((field) => fieldProblems[field] ?? []),
                      ...(serverProblem ? [serverProblem.messageKey] : []),
                    ]),
                  ]
                  const problemId = `student-problem-${row.key}`
                  const fieldProps = (field: StudentField) => ({
                    id: inputId(field, row.key),
                    'aria-label': `${t(`accounts.col.${field}`)} ${rowNumber}`,
                    'aria-invalid': fieldProblems[field] || serverProblem ? true : undefined,
                    'aria-describedby': messages.length > 0 ? problemId : undefined,
                    value: row[field],
                    autoComplete: 'off',
                    onChange: (event: ChangeEvent<HTMLInputElement>) =>
                      updateRow(row.key, field, event.currentTarget.value),
                    onBlur: () => touch(row.key, field),
                  })
                  return (
                    <Fragment key={row.key}>
                      <tr className={messages.length > 0 ? 'row-invalid' : undefined}>
                        <td className="row-number">{rowNumber}</td>
                        <td>
                          <input
                            type="text"
                            {...fieldProps('fullName')}
                            aria-required="true"
                            maxLength={MAX_FULL_NAME_LENGTH}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className="narrow"
                            {...fieldProps('grade')}
                            maxLength={MAX_GRADE_LENGTH}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            {...fieldProps('username')}
                            maxLength={32}
                            autoCapitalize="none"
                            spellCheck={false}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className="narrow"
                            {...fieldProps('pin')}
                            inputMode="numeric"
                            maxLength={6}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="row-remove"
                            aria-label={t('accounts.removeRow', { row: rowNumber })}
                            disabled={rows.length === 1}
                            onClick={() => removeRow(row.key)}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                      {messages.length > 0 ? (
                        <tr className="row-problem">
                          <td />
                          <td colSpan={5}>
                            <small className="form-error" id={problemId}>
                              {t('accounts.rowProblem', {
                                row: rowNumber,
                                problem: messages.map((key) => actionMessage(key)).join(' '),
                              })}
                            </small>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn outline sm"
              disabled={rows.length >= maxRows}
              onClick={addRow}
            >
              {t('accounts.addRow')}
            </button>
            <button
              type="button"
              className="btn outline sm"
              onClick={() => csvDialog.current?.showModal()}
            >
              <Upload aria-hidden="true" size={14} />
              {t('accounts.csvButton')}
            </button>
          </div>
          {csvLoaded ? (
            <p className="form-success" role="status">
              {t('accounts.csvLoaded', { count: csvLoaded.count, file: csvLoaded.file })}
            </p>
          ) : null}
          {csvLoaded && csvProblems.length > 0 ? csvProblemList() : null}
        </section>

        {showValidation ? (
          <p className="form-error" role="alert">
            {actionMessage(state.messageKey, state.messageValues)}
          </p>
        ) : null}
        <div className="form-actions">
          <SubmitButton />
        </div>
      </form>

      <dialog
        className="student-dialog"
        ref={csvDialog}
        aria-labelledby="csv-dialog-title"
        onClick={(event) => {
          if (event.target === csvDialog.current) csvDialog.current.close()
        }}
      >
        <div className="modal-head">
          <div>
            <span className="eyebrow">{t('accounts.manualHeading')}</span>
            <h2 id="csv-dialog-title">{t('accounts.csvHeading')}</h2>
          </div>
          <button
            className="close"
            type="button"
            aria-label={t('accounts.close')}
            onClick={() => csvDialog.current?.close()}
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
        <div className="modal-body">
          <p>{t('accounts.csvIntro')}</p>
          <div className="upload">
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label={t('accounts.csvChoose')}
              onChange={(event) => void handleCsv(event)}
            />
            <strong>{t('accounts.csvChoose')}</strong>
            <small>CSV · UTF-8</small>
          </div>
          {!csvLoaded && csvProblems.length > 0 ? csvProblemList() : null}

          <div className="csv-format">
            <div className="csv-format-head">
              <strong>{t('accounts.csvFormatHeading')}</strong>
              <button
                type="button"
                className="btn outline sm"
                onClick={() =>
                  downloadCsv('student-accounts-template.csv', toCsv(CSV_COLUMNS, EXAMPLE_ROWS))
                }
              >
                {t('accounts.csvTemplate')}
              </button>
            </div>
            <p>{t('accounts.csvFormatHeader')}</p>
            <div className="table-scroll">
              <table className="student-table">
                <thead>
                  <tr>
                    <th>{t('accounts.csvFormatColumn')}</th>
                    <th>{t('accounts.csvFormatRequired')}</th>
                    <th>{t('accounts.csvFormatMeaning')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <code>full_name</code>
                    </td>
                    <td>{t('accounts.csvFormatYes')}</td>
                    <td>{t('accounts.csvFormatFullName')}</td>
                  </tr>
                  <tr>
                    <td>
                      <code>grade</code>
                    </td>
                    <td>{t('accounts.csvFormatNo')}</td>
                    <td>{t('accounts.csvFormatGrade')}</td>
                  </tr>
                  <tr>
                    <td>
                      <code>username</code>
                    </td>
                    <td>{t('accounts.csvFormatNo')}</td>
                    <td>{t('accounts.csvFormatUsername')}</td>
                  </tr>
                  <tr>
                    <td>
                      <code>pin</code>
                    </td>
                    <td>{t('accounts.csvFormatNo')}</td>
                    <td>{t('accounts.csvFormatPin')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>{t('accounts.csvFormatExample')}</p>
            <pre>
              {[CSV_COLUMNS.join(','), ...EXAMPLE_ROWS.map((row) => row.join(','))].join('\n')}
            </pre>
            <p className="muted">{t('accounts.csvFormatNotes', { max: maxRows })}</p>
          </div>
        </div>
      </dialog>
    </>
  )
}
