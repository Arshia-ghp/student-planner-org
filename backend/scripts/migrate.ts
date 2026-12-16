import 'dotenv/config'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadConfig } from '../src/config.js'
import { createPool } from '../src/db.js'

const config = loadConfig()
const pool = createPool(config)

if (!pool) {
  throw new Error('DATABASE_URL is required to run migrations.')
}

const client = await pool.connect()
const migrationsDirectory = join(process.cwd(), 'migrations')

try {
  await client.query('SELECT pg_advisory_lock($1::bigint)', [842019317])
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  const files = (await readdir(migrationsDirectory))
    .filter(file => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
    .sort()

  if (files.length === 0) {
    throw new Error('No SQL migrations were found.')
  }

  for (const file of files) {
    const existing = await client.query(
      'SELECT 1 FROM schema_migrations WHERE version = $1',
      [file]
    )
    if (existing.rowCount) {
      console.info(`Migration already applied: ${file}`)
      continue
    }

    const sql = await readFile(join(migrationsDirectory, file), 'utf8')
    await client.query('BEGIN')
    try {
      await client.query(sql)
      await client.query(
        'INSERT INTO schema_migrations (version) VALUES ($1)',
        [file]
      )
      await client.query('COMMIT')
      console.info(`Migration applied: ${file}`)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }
} finally {
  try {
    await client.query('SELECT pg_advisory_unlock($1::bigint)', [842019317])
  } finally {
    client.release()
    await pool.end()
  }
}
