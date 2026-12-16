import { requireProfile } from '@/lib/auth'
import { evidencePathsOf } from '@/lib/submissions/rules'
import { getFallbackContent } from '@/lib/content'
import { getLocale, getTranslator } from '@/lib/i18n/server'
import type { Locale } from '@/lib/i18n/config'
import { createClient } from '@/lib/supabase/server'
import type {
  Activity,
  Badge,
  BadgeTier,
  Island,
  LearningMode,
  LearningSession,
  Profile,
  SessionAttendance,
  StudentBadge,
  StudentLearningSummary,
  Submission,
  WorkspaceData,
} from '@/lib/types'

interface ActivityRow {
  id: string
  island_id: string
  badge_id: string
  title: string
  title_ind: string | null
  description: string | null
  description_ind: string | null
  mode: LearningMode
  duration_minutes: number
  steps: unknown
  steps_ind: unknown
}

interface IslandRow {
  id: string
  name: string
  name_ind: string | null
  tagline: string | null
  tagline_ind: string | null
  description: string | null
  description_ind: string | null
}

interface BadgeRow {
  id: string
  name: string
  name_ind: string | null
  icon: string | null
  description: string | null
  description_ind: string | null
}

/** Indonesian when a translation exists, English otherwise. */
function pickText(english: string | null, indonesian: string | null, locale: Locale): string {
  const preferred = locale === 'id' ? indonesian : english
  return preferred?.trim() || english?.trim() || ''
}

/**
 * Falls back as a whole array rather than element by element: a half-translated ordered instruction
 * list is worse than a consistently English one.
 *
 * The database constrains `steps_ind` to be an array but deliberately does not require a matching
 * length, so that English steps stay editable on their own. A count mismatch therefore means the
 * translation is stale, and the English list wins until someone retranslates it.
 */
function pickSteps(english: unknown, indonesian: unknown, locale: Locale): string[] {
  const source = Array.isArray(english) ? english : []
  const translated = Array.isArray(indonesian) ? indonesian : null
  const preferred =
    locale === 'id' && translated && translated.length === source.length ? translated : source
  return preferred.map(String)
}

interface StudentLearningSummaryRow {
  session_count: number | string | null
  learning_minutes: number | string | null
  habitats: unknown
}

function mapContent(
  islandRows: IslandRow[],
  activityRows: ActivityRow[],
  badgeRows: BadgeRow[],
  locale: Locale,
  badgeFallbackName: string,
) {
  const islands: Island[] = islandRows.map((row) => ({
    id: row.id,
    name: pickText(row.name, row.name_ind, locale),
    tagline: pickText(row.tagline, row.tagline_ind, locale),
    description: pickText(row.description, row.description_ind, locale),
    className: row.id === 'bidara' ? '' : row.id,
  }))
  const badges: Badge[] = badgeRows.map((row) => ({
    id: row.id,
    name: pickText(row.name, row.name_ind, locale),
    icon: row.icon ?? '✦',
    description: pickText(row.description, row.description_ind, locale),
  }))
  const badgeById = new Map(badges.map((badge) => [badge.id, badge]))
  const activities: Activity[] = activityRows.map((row) => ({
    id: row.id,
    islandId: row.island_id,
    badgeId: row.badge_id,
    badgeName: badgeById.get(row.badge_id)?.name ?? badgeFallbackName,
    title: pickText(row.title, row.title_ind, locale),
    mode: row.mode,
    icon: badgeById.get(row.badge_id)?.icon ?? '✦',
    minutes: row.duration_minutes,
    description: pickText(row.description, row.description_ind, locale),
    steps: pickSteps(row.steps, row.steps_ind, locale),
  }))

  return { islands, activities, badges }
}

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

const EVIDENCE_URL_SECONDS = 3600

/** One request signs every photo, instead of one request per submission. */
async function signEvidenceUrls(
  supabase: SupabaseServerClient,
  paths: string[],
): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map()
  const { data, error } = await supabase.storage
    .from('evidence')
    .createSignedUrls(paths, EVIDENCE_URL_SECONDS)
  if (error || !data) return new Map()
  return new Map(
    data.flatMap((entry) =>
      entry.path && entry.signedUrl && !entry.error ? [[entry.path, entry.signedUrl] as const] : [],
    ),
  )
}

async function loadSubmissions(supabase: SupabaseServerClient, withEvidenceUrls: boolean) {
  const result = await supabase
    .from('submissions')
    .select(
      'id, client_submission_id, student_id, activity_id, reflection, evidence_path, evidence_paths, status, review_note, created_at, reviewed_at, edited_at',
    )
    .order('created_at', { ascending: false })
  if (result.error) throw result.error

  const rows = result.data ?? []
  const evidenceUrls = withEvidenceUrls
    ? await signEvidenceUrls(
        supabase,
        rows.flatMap((row) => evidencePathsOf(row)),
      )
    : new Map<string, string>()
  return { rows, evidenceUrls }
}

async function loadAwards(supabase: SupabaseServerClient): Promise<StudentBadge[]> {
  const awardResult = await supabase
    .from('student_badges')
    .select('student_id, badge_id, award_tier, awarded_at')

  if (awardResult.error && ['42703', 'PGRST204'].includes(awardResult.error.code)) {
    const legacyAwards = await supabase
      .from('student_badges')
      .select('student_id, badge_id, awarded_at')
    if (legacyAwards.error) throw legacyAwards.error
    return (legacyAwards.data ?? []).map((award) => ({
      ...award,
      award_tier: 'learning' as BadgeTier,
    }))
  }
  if (awardResult.error) throw awardResult.error
  return (awardResult.data ?? []) as StudentBadge[]
}

interface RoleData {
  sessions: LearningSession[]
  attendance: SessionAttendance[]
  studentLearning: StudentLearningSummary
}

const EMPTY_LEARNING: StudentLearningSummary = {
  session_count: 0,
  learning_minutes: 0,
  habitats: [],
}

async function loadStaffSessions(supabase: SupabaseServerClient): Promise<RoleData> {
  const [sessionResult, attendanceResult] = await Promise.all([
    supabase
      .from('learning_sessions')
      .select(
        'id, school_id, teacher_id, island_id, title, session_type, occurred_on, duration_minutes, habitat, teacher_reflection, field_observation, created_at',
      )
      .order('occurred_on', { ascending: false }),
    supabase.from('session_attendance').select('session_id, student_id, present'),
  ])

  if (sessionResult.error || attendanceResult.error) {
    return { sessions: [], attendance: [], studentLearning: EMPTY_LEARNING }
  }
  const attendance = (attendanceResult.data ?? []) as SessionAttendance[]
  const sessions = (sessionResult.data ?? []).map((session) => ({
    ...session,
    attendanceCount: attendance.filter(
      (record) => record.session_id === session.id && record.present,
    ).length,
  })) as LearningSession[]
  return { sessions, attendance, studentLearning: EMPTY_LEARNING }
}

async function loadStudentLearning(supabase: SupabaseServerClient): Promise<RoleData> {
  const summaryResult = await supabase.rpc('get_my_learning_record')
  const summary = summaryResult.error
    ? undefined
    : (summaryResult.data?.[0] as StudentLearningSummaryRow | undefined)
  return {
    sessions: [],
    attendance: [],
    studentLearning: summary
      ? {
          session_count: Number(summary.session_count ?? 0),
          learning_minutes: Number(summary.learning_minutes ?? 0),
          habitats: Array.isArray(summary.habitats)
            ? summary.habitats.filter((habitat): habitat is string => typeof habitat === 'string')
            : [],
        }
      : EMPTY_LEARNING,
  }
}

/**
 * Everything a protected page shows. After the (request-cached) profile, every query runs in one
 * parallel batch, so a page waits for about two database round trips instead of a chain of them.
 *
 * Signing private photo links is a further request, so only pages that display photos ask for it
 * with `evidenceUrls`; elsewhere each submission's `evidenceUrls` is empty.
 */
export async function getWorkspaceData(
  options: { evidenceUrls?: boolean } = {},
): Promise<WorkspaceData> {
  const profile = await requireProfile()
  const [locale, t, supabase] = await Promise.all([getLocale(), getTranslator(), createClient()])

  const [
    submissionData,
    peopleResult,
    islandResult,
    activityResult,
    badgeResult,
    awards,
    roleData,
  ] = await Promise.all([
    loadSubmissions(supabase, options.evidenceUrls ?? false),
    supabase
      .from('profiles')
      .select(
        'id, full_name, role, school_id, village, grade, username, joined_year, schools(id, name, village)',
      )
      .order('full_name'),
    supabase
      .from('islands')
      .select('id, name, name_ind, tagline, tagline_ind, description, description_ind')
      .order('sort_order'),
    supabase
      .from('activities')
      .select(
        'id, island_id, badge_id, title, title_ind, description, description_ind, mode, duration_minutes, steps, steps_ind',
      )
      .eq('published', true)
      .order('sort_order'),
    supabase
      .from('badges')
      .select('id, name, name_ind, description, description_ind, icon')
      .order('name'),
    loadAwards(supabase),
    profile.role === 'student' ? loadStudentLearning(supabase) : loadStaffSessions(supabase),
  ])

  if (peopleResult.error) throw peopleResult.error

  const content =
    islandResult.error || activityResult.error || badgeResult.error
      ? getFallbackContent(locale)
      : mapContent(
          (islandResult.data ?? []) as IslandRow[],
          (activityResult.data ?? []) as ActivityRow[],
          (badgeResult.data ?? []) as BadgeRow[],
          locale,
          t('content.badgeFallback'),
        )

  const people = (peopleResult.data ?? []) as unknown as Profile[]
  const names = new Map(people.map((person) => [person.id, person.full_name]))
  const submissions = submissionData.rows.map((submission) => ({
    ...submission,
    evidence_paths: evidencePathsOf(submission),
    evidenceUrls: evidencePathsOf(submission).flatMap((path) => {
      const url = submissionData.evidenceUrls.get(path)
      return url ? [url] : []
    }),
    evidence: evidencePathsOf(submission).map((path) => ({
      path,
      url: submissionData.evidenceUrls.get(path) ?? null,
    })),
    studentName: names.get(submission.student_id) ?? t('content.studentFallback'),
  })) as Submission[]

  return {
    profile,
    submissions,
    people,
    awards,
    ...roleData,
    ...content,
  }
}
