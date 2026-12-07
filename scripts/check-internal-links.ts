import path from 'node:path'
import { formatIssues, scanRepository } from '../lib/internal-link-check.ts'

/**
 * Fail when a blog post, guide, or other published page links to a lounge
 * or airport URL that cannot be right: unknown slug, airport code that is
 * not that lounge's airport, unknown airport, or a path with no page.
 *
 * Uses data/lounge-directory.json. No database and no network.
 */

const root = path.resolve(import.meta.dirname, '..')

let result: ReturnType<typeof scanRepository>
try {
  result = scanRepository(root)
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}

if (result.issues.length === 0) {
  console.log(`Internal links OK (${result.links} links in ${result.files} files)`)
  process.exit(0)
}

console.error(formatIssues(result.issues))
console.error(`\n${result.issues.length} broken internal link${result.issues.length === 1 ? '' : 's'}`)
process.exit(1)
