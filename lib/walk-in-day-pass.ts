/**
 * Lounges whose `guest_fee` is the operator's published day pass price, checked
 * on the operator's own page on 2026-12-26. The database files their day pass
 * under "membership", so the rule below would read the price as a guest fee
 * and tell readers they cannot pay to enter. Names in lower case.
 */
const WALK_IN_PRICE_CONFIRMED = new Set([
  'national bank lounge',
  'desjardins odyssey lounge (international)',
  'desjardins odyssey lounge (transborder)',
])

/**
 * Whether the operator brand ACTUALLY sells walk-in day passes to the general
 * public. Used by the UI to decide whether to display `guest_fee` as a
 * prominent "Book Now $XX" price on the primary card. Air Canada MLLs have
 * a `guest_fee` in the DB — but that is the additional-guest fee an eligible
 * *member* pays to bring a companion, NOT a walk-in ticket price. Showing it
 * as "Book Now $59" would be misleading to a non-member reader.
 */
export function sellsWalkInDayPass(loungeName: string, accessTypes: readonly { type: string; name: string }[]): boolean {
  const n = loungeName.toLowerCase()
  if (WALK_IN_PRICE_CONFIRMED.has(n)) return true
  if (n.includes('plaza premium')) return true
  if (n.includes('aspire'))         return true
  if (n.includes('westjet'))        return true
  // Fall-through: only if the DB explicitly marks a day_pass access type NOT
  // labelled as an "add-on" or "fare" (which are fare-conditional, not walk-in)
  return accessTypes.some(at =>
    at.type === 'day_pass' && !/add[- ]on|fare/i.test(at.name)
  )
}
