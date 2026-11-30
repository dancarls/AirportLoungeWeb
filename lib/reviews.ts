import 'server-only'
import type { Profile, Review } from '@/lib/types'
import type { ReviewInput } from '@/lib/review-input'
import { db } from '@/lib/db'
import {
  getReviewProfile as readProfile,
  listLoungeReviews as readLoungeReviews,
  listUserReviews as readUserReviews,
  loungeReviewTarget,
  prepareReviewTables,
  upsertReview,
  type ReviewerIdentity,
} from '@/lib/reviews-store'

let ready: Promise<void> | null = null

async function readySchema(): Promise<void> {
  if (!ready) {
    ready = prepareReviewTables(db).catch(err => {
      ready = null
      throw err
    })
  }
  await ready
}

export async function listLoungeReviews(loungeId: string): Promise<Review[]> {
  await readySchema()
  return readLoungeReviews(db, loungeId)
}

export async function listUserReviews(userId: string): Promise<Review[]> {
  await readySchema()
  return readUserReviews(db, userId)
}

export async function getReviewProfile(userId: string): Promise<Profile | null> {
  await readySchema()
  return readProfile(db, userId)
}

export async function findLoungeForReview(
  loungeId: string,
): Promise<{ iata: string; slug: string } | null> {
  await readySchema()
  return loungeReviewTarget(db, loungeId)
}

export async function saveReview(
  reviewer: ReviewerIdentity,
  input: ReviewInput,
): Promise<Review> {
  await readySchema()
  return upsertReview(db, reviewer, input)
}
