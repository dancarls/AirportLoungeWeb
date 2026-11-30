/**
 * Pure validation for traveller reviews. The lounge page posts this shape;
 * the API ignores any client-supplied user id and uses the signed-in session.
 */

const VISIT_TYPES = new Set([
  'business_travel',
  'leisure_travel',
  'layover',
  'day_pass',
  'first_class',
  'credit_card_access',
  'membership',
  'lounge_pass',
])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ReviewInput {
  loungeId: string
  title: string
  body: string
  overallRating: number
  foodRating: number | null
  cleanlinessRating: number | null
  staffRating: number | null
  wifiRating: number | null
  visitDate: string
  visitType: string | null
  accessMethod: string | null
  pros: string | null
  cons: string | null
  wouldReturn: boolean
}

export type ReviewParseResult =
  | { ok: true; value: ReviewInput }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredText(value: unknown, label: string, max: number): string | { error: string } {
  if (typeof value !== 'string') return { error: `${label} is required.` }
  const trimmed = value.trim()
  if (!trimmed) return { error: `${label} is required.` }
  if (trimmed.length > max) return { error: `${label} must be ${max} characters or fewer.` }
  return trimmed
}

function optionalText(value: unknown, label: string, max: number): string | null | { error: string } {
  if (value == null || value === '') return null
  if (typeof value !== 'string') return { error: `${label} is not valid.` }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) return { error: `${label} must be ${max} characters or fewer.` }
  return trimmed
}

/** Star pickers submit 0 when the traveller skipped an optional category. */
function optionalRating(value: unknown, label: string): number | null | { error: string } {
  if (value == null || value === '' || value === 0) return null
  return requiredRating(value, label)
}

function requiredRating(value: unknown, label: string): number | { error: string } {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    return { error: `${label} must be a whole number from 1 to 5.` }
  }
  return value
}

function isError<T>(value: T | { error: string }): value is { error: string } {
  return typeof value === 'object' && value !== null && 'error' in value
}

function validVisitDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year < 2000) return false
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return false
  }
  const tomorrow = new Date()
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return value <= tomorrow.toISOString().slice(0, 10)
}

export function parseReviewInput(body: unknown): ReviewParseResult {
  if (!isRecord(body)) return { ok: false, error: 'Invalid review.' }

  const loungeId = body.lounge_id
  if (typeof loungeId !== 'string' || !UUID_RE.test(loungeId)) {
    return { ok: false, error: 'That lounge could not be found.' }
  }

  const title = requiredText(body.title, 'Title', 140)
  if (isError(title)) return { ok: false, error: title.error }
  const reviewBody = requiredText(body.body, 'Review', 5000)
  if (isError(reviewBody)) return { ok: false, error: reviewBody.error }

  const overall = requiredRating(body.overall_rating, 'Overall rating')
  if (isError(overall)) return { ok: false, error: overall.error }
  const food = optionalRating(body.food_rating, 'Food rating')
  if (isError(food)) return { ok: false, error: food.error }
  const cleanliness = optionalRating(body.cleanliness_rating, 'Cleanliness rating')
  if (isError(cleanliness)) return { ok: false, error: cleanliness.error }
  const staff = optionalRating(body.staff_rating, 'Staff rating')
  if (isError(staff)) return { ok: false, error: staff.error }
  const wifi = optionalRating(body.wifi_rating, 'WiFi rating')
  if (isError(wifi)) return { ok: false, error: wifi.error }

  if (typeof body.visit_date !== 'string' || !validVisitDate(body.visit_date)) {
    return { ok: false, error: 'Enter the date you visited.' }
  }

  let visitType: string | null = null
  if (body.visit_type != null && body.visit_type !== '') {
    if (typeof body.visit_type !== 'string' || !VISIT_TYPES.has(body.visit_type)) {
      return { ok: false, error: 'That visit type is not valid.' }
    }
    visitType = body.visit_type
  }

  const accessMethod = optionalText(body.access_method, 'Access method', 160)
  if (isError(accessMethod)) return { ok: false, error: accessMethod.error }
  const pros = optionalText(body.pros, 'Pros', 1000)
  if (isError(pros)) return { ok: false, error: pros.error }
  const cons = optionalText(body.cons, 'Cons', 1000)
  if (isError(cons)) return { ok: false, error: cons.error }

  if (typeof body.would_return !== 'boolean') {
    return { ok: false, error: 'Say whether you would return.' }
  }

  return {
    ok: true,
    value: {
      loungeId,
      title,
      body: reviewBody,
      overallRating: overall,
      foodRating: food,
      cleanlinessRating: cleanliness,
      staffRating: staff,
      wifiRating: wifi,
      visitDate: body.visit_date,
      visitType,
      accessMethod,
      pros,
      cons,
      wouldReturn: body.would_return,
    },
  }
}

/** Name shown on a public review. Comes from signup metadata, then the email local-part. */
export function displayNameForUser(user: {
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}): string | null {
  const raw = user.user_metadata?.name
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name) return name.slice(0, 80)
  const local = user.email?.split('@')[0]?.trim() ?? ''
  if (local) return local.slice(0, 80)
  return null
}
