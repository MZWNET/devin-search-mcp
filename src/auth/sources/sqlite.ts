import { DatabaseSync } from 'node:sqlite'
import * as valibot from 'valibot'
import { nonEmpty } from '../../shared/text.ts'

const sqliteAuthSchema = valibot.object({
  apiKey: valibot.optional(valibot.string()),
})

export function extractTokenFromSqlite(dbPath: string): string | undefined {
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true })
  try {
    const row = db.prepare("SELECT value FROM ItemTable WHERE key = 'windsurfAuthStatus'").get() as
      | { value?: unknown }
      | undefined
    if (row === undefined || typeof row.value !== 'string') return undefined
    const parsed = valibot.safeParse(sqliteAuthSchema, JSON.parse(row.value))
    return parsed.success ? nonEmpty(parsed.output.apiKey) : undefined
  } finally {
    db.close()
  }
}
