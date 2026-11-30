/**
 * Postgres stand-in for the old Supabase query chains in scripts/*.
 * Talks to DATABASE_URL. Ignores the Supabase URL and service key arguments
 * so existing scripts keep their call shape. Does not upload objects;
 * use scripts/copy-lounge-images.mjs for MinIO.
 */
import postgres from 'postgres'

const IDENT = /^[a-z_][a-z0-9_]*$/i

function ident(name) {
  if (!IDENT.test(name)) throw new Error(`Refusing identifier ${name}`)
  return name
}

function connection() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('DATABASE_URL is not set. Maintenance scripts now use the VPS database.')
    process.exit(1)
  }
  return postgres(url, {
    max: 1,
    prepare: false,
    ssl: url.includes('localhost') || url.includes('127.0.0.1') ? false : 'require',
  })
}

let client = null
function sql() {
  if (!client) client = connection()
  return client
}

function splitSelect(input) {
  const parts = []
  let current = ''
  let depth = 0
  for (const ch of input) {
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (ch === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

function parseSelect(input) {
  if (!input || input.trim() === '*') return { columns: ['*'], embeds: [] }
  const columns = []
  const embeds = []
  for (const part of splitSelect(input)) {
    const embed = part.match(/^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)\(([^)]+)\)$/i)
    if (embed) {
      embeds.push({
        alias: embed[1] || embed[2],
        table: embed[2],
        columns: embed[3].split(',').map(col => ident(col.trim())),
      })
    } else {
      columns.push(ident(part))
    }
  }
  return { columns: columns.length ? columns : ['*'], embeds }
}

class Query {
  constructor(table) {
    this.table = ident(table)
    this.filters = []
    this.orders = []
    this.columns = '*'
    this.op = 'select'
    this.patch = null
    this.rows = null
    this.limitN = null
    this.singleMode = null
    this.returning = null
  }

  select(cols = '*') {
    if (this.op === 'select') this.columns = cols
    else this.returning = cols
    return this
  }

  eq(col, val) { this.filters.push({ op: 'eq', col: ident(col), val }); return this }
  neq(col, val) { this.filters.push({ op: 'neq', col: ident(col), val }); return this }
  in(col, vals) { this.filters.push({ op: 'in', col: ident(col), val: vals }); return this }
  ilike(col, pattern) { this.filters.push({ op: 'ilike', col: ident(col), val: pattern }); return this }
  is(col, val) { this.filters.push({ op: 'is', col: ident(col), val }); return this }
  or(expr) {
    const ors = String(expr).split(',').map(part => {
      const match = part.trim().match(/^([a-z_][a-z0-9_]*)\.ilike\.(.*)$/i)
      if (!match) throw new Error(`Unsupported or() filter: ${part}`)
      return { col: ident(match[1]), pattern: match[2] }
    })
    this.filters.push({ op: 'or-ilike', ors })
    return this
  }

  order(col, opts = {}) {
    this.orders.push({ col: ident(String(col).split('.')[0]), asc: opts.ascending !== false })
    return this
  }

  limit(n) { this.limitN = Number(n); return this }
  maybeSingle() { this.singleMode = 'maybe'; return this }
  single() { this.singleMode = 'single'; return this }
  update(patch) { this.op = 'update'; this.patch = patch; return this }
  insert(rows) { this.op = 'insert'; this.rows = Array.isArray(rows) ? rows : [rows]; return this }
  delete() { this.op = 'delete'; return this }

  then(resolve, reject) {
    return this.run().then(resolve, reject)
  }

  where() {
    const params = []
    const clauses = []
    for (const filter of this.filters) {
      if (filter.op === 'eq') {
        params.push(filter.val)
        clauses.push(`${filter.col} = $${params.length}`)
      } else if (filter.op === 'neq') {
        params.push(filter.val)
        clauses.push(`${filter.col} <> $${params.length}`)
      } else if (filter.op === 'in') {
        params.push(filter.val)
        clauses.push(`${filter.col} = ANY($${params.length})`)
      } else if (filter.op === 'ilike') {
        params.push(filter.val)
        clauses.push(`${filter.col} ILIKE $${params.length}`)
      } else if (filter.op === 'is') {
        clauses.push(filter.val == null ? `${filter.col} IS NULL` : `${filter.col} IS NOT NULL`)
      } else if (filter.op === 'or-ilike') {
        const bits = filter.ors.map(item => {
          params.push(item.pattern)
          return `${item.col} ILIKE $${params.length}`
        })
        clauses.push(`(${bits.join(' OR ')})`)
      }
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
  }

  async execute() {
    const db = sql()
    const where = this.where()
    const order = this.orders.length
      ? `ORDER BY ${this.orders.map(item => `${item.col} ${item.asc ? 'ASC' : 'DESC'}`).join(', ')}`
      : ''
    const limit = this.limitN ? `LIMIT ${this.limitN}` : ''
    if (this.op === 'select') {
      const parsed = parseSelect(this.columns)
      const cols = parsed.columns.includes('*') ? '*' : parsed.columns.join(', ')
      const rows = await db.unsafe(
        `SELECT ${cols} FROM ${this.table} ${where.sql} ${order} ${limit}`,
        where.params,
      )
      return hydrate(db, this.table, rows, parsed.embeds)
    }
    if (this.op === 'update') {
      const keys = Object.keys(this.patch).map(ident)
      const params = [...where.params]
      const sets = keys.map(key => {
        const value = this.patch[key]
        if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
          params.push(JSON.stringify(value))
          return `${key} = $${params.length}::jsonb`
        }
        params.push(value)
        return `${key} = $${params.length}`
      })
      const returning = this.returning ? `RETURNING ${this.returning === '*' ? '*' : splitSelect(this.returning).map(ident).join(', ')}` : 'RETURNING *'
      return db.unsafe(
        `UPDATE ${this.table} SET ${sets.join(', ')} ${where.sql} ${returning}`,
        params,
      )
    }
    if (this.op === 'delete') {
      return db.unsafe(`DELETE FROM ${this.table} ${where.sql}`, where.params)
    }
    const keys = Object.keys(this.rows[0] || {}).map(ident)
    const params = []
    const tuples = this.rows.map(row => {
      const bits = keys.map(key => {
        const value = row[key]
        if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
          params.push(JSON.stringify(value))
          return `$${params.length}::jsonb`
        }
        params.push(value)
        return `$${params.length}`
      })
      return `(${bits.join(', ')})`
    })
    const returning = this.returning ? `RETURNING ${this.returning === '*' ? '*' : splitSelect(this.returning).map(ident).join(', ')}` : 'RETURNING *'
    return db.unsafe(
      `INSERT INTO ${this.table} (${keys.join(', ')}) VALUES ${tuples.join(', ')} ${returning}`,
      params,
    )
  }

  async run() {
    try {
      const data = await this.execute()
      if (this.singleMode === 'single') {
        if (!Array.isArray(data) || data.length !== 1) {
          return { data: null, error: { message: 'Expected one row' } }
        }
        return { data: data[0], error: null }
      }
      if (this.singleMode === 'maybe') return { data: data[0] ?? null, error: null }
      return { data, error: null }
    } catch (err) {
      return { data: null, error: { message: err instanceof Error ? err.message : String(err) } }
    }
  }
}

async function hydrate(db, table, rows, embeds) {
  if (!embeds.length || !rows.length) return rows
  const parentKey = table === 'lounges' ? 'id' : 'id'
  for (const embed of embeds) {
    const fk = embed.table === 'airports' ? 'airport_id' : embed.table === 'lounge_images' ? 'id' : null
    if (!fk) continue
    if (embed.table === 'airports') {
      const ids = [...new Set(rows.map(row => row.airport_id).filter(Boolean))]
      const cols = embed.columns.includes('id') ? embed.columns : ['id', ...embed.columns]
      const related = ids.length
        ? await db.unsafe(`SELECT ${cols.join(', ')} FROM airports WHERE id = ANY($1)`, [ids])
        : []
      const byId = new Map(related.map(row => [row.id, row]))
      for (const row of rows) row[embed.alias] = byId.get(row.airport_id) ?? null
    } else if (embed.table === 'lounge_images') {
      const ids = rows.map(row => row[parentKey])
      const related = await db.unsafe(
        `SELECT lounge_id, ${embed.columns.join(', ')} FROM lounge_images WHERE lounge_id = ANY($1)`,
        [ids],
      )
      const grouped = new Map()
      for (const row of related) {
        const list = grouped.get(row.lounge_id) ?? []
        list.push(row)
        grouped.set(row.lounge_id, list)
      }
      for (const row of rows) row[embed.alias] = grouped.get(row.id) ?? []
    }
  }
  return rows
}

export function createClient() {
  return {
    from(table) { return new Query(table) },
    storage: {
      from() {
        return {
          async upload() {
            return { data: null, error: { message: 'Use scripts/copy-lounge-images.mjs to upload to MinIO.' } }
          },
        }
      },
    },
  }
}
