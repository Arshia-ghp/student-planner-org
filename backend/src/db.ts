import pg from 'pg'
import type { AppConfig } from './config.js'

const { Pool } = pg

export function createPool(config: AppConfig): pg.Pool | undefined {
  if (!config.databaseUrl) return undefined

  return new Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    query_timeout: 12000
  })
}
