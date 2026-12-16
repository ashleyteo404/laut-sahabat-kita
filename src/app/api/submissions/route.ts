import { NextResponse, type NextRequest } from 'next/server'
import { enSource, type ActionMessageKey } from '@/lib/i18n/dictionaries/en'
import {
  processActivitySubmission,
  processSubmissionEdit,
  type SubmissionProcessingResult,
} from '@/lib/submissions/server'

// Responses carry a key plus an English fallback: the caller may be the service worker, which has
// no dictionary but can store the key for the page to translate later.
function errorResponse(status: number, messageKey: ActionMessageKey) {
  return NextResponse.json(
    { status: 'error', messageKey, message: enSource[messageKey] },
    { status },
  )
}

async function handle(
  request: NextRequest,
  process: (formData: FormData) => Promise<SubmissionProcessingResult>,
) {
  const contentLength = Number(request.headers.get('content-length') ?? 0)
  if (contentLength > 4 * 1024 * 1024) {
    return errorResponse(413, 'action.submission.photoTooLarge')
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return errorResponse(400, 'action.submission.invalid')
  }

  const result = await process(formData)
  return NextResponse.json(
    {
      status: result.ok ? 'success' : 'error',
      messageKey: result.messageKey,
      message: result.message,
    },
    { status: result.status },
  )
}

/** A new submission, sent from the offline queue or the service worker. */
export function POST(request: NextRequest) {
  return handle(request, processActivitySubmission)
}

/** An edit to work still waiting for review. Sent directly by the page, never queued. */
export function PATCH(request: NextRequest) {
  return handle(request, processSubmissionEdit)
}
