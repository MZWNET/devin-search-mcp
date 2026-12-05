import * as valibot from 'valibot'
import { nonEmpty } from '../../shared/text.ts'
import { normalizeGrant } from '../grant-store.ts'

const jsonRecordSchema = valibot.record(valibot.string(), valibot.unknown())

export function extractTokenFromJson(text: string): string | undefined {
  const parsed = valibot.safeParse(jsonRecordSchema, JSON.parse(text))
  if (!parsed.success) return undefined
  const grant = normalizeGrant(parsed.output)
  if (grant !== undefined) return grant.token
  for (const key of ['token', 'apiKey', 'api_key', 'accessToken', 'access_token']) {
    const candidate = parsed.output[key]
    if (typeof candidate === 'string') {
      const value = nonEmpty(candidate)
      if (value !== undefined) return value
    }
  }
  return undefined
}
