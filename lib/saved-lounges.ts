import 'server-only'
import { db } from '@/lib/db'
import type { Lounge } from '@/lib/types'

export async function listSavedLounges(userId: string): Promise<Lounge[]> {
  return db<Lounge[]>`
    SELECT l.*,
      row_to_json(a) AS airport,
      COALESCE(
        (SELECT json_agg(am.* ORDER BY am.id ASC)
         FROM lounge_amenities la
         JOIN amenities am ON am.id = la.amenity_id
         WHERE la.lounge_id = l.id),
        '[]'::json
      ) AS amenities,
      COALESCE(
        (SELECT json_agg(i.* ORDER BY i.is_primary DESC, i.sort_order ASC NULLS LAST, i.id ASC)
         FROM lounge_images i
         WHERE i.lounge_id = l.id),
        '[]'::json
      ) AS images
    FROM saved_lounges s
    JOIN lounges l ON l.id = s.lounge_id
    JOIN airports a ON a.id = l.airport_id
    WHERE s.user_id = ${userId}
    ORDER BY s.created_at DESC, l.name ASC
  `
}
