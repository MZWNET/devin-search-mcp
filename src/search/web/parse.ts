import * as valibot from 'valibot'
import { redactSecrets } from '../../auth/token.ts'
import { fail } from '../../errors.ts'

export interface WebSearchSource {
  url: string
  title: string
  snippet: string
}

export interface WebSearchResult {
  content: string
  sources: WebSearchSource[]
  truncated: boolean
}

const webRowSchema = valibot.record(valibot.string(), valibot.unknown())
const webPayloadSchema = valibot.object({
  results: valibot.array(valibot.unknown()),
})

function firstNonEmptyField(row: Record<string, unknown>, keys: readonly string[], cap: number, token: string): string {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.length > 0) return redactSecrets(trimmed.slice(0, cap), [token])
    }
  }
  return ''
}

function isSafeWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.username === '' && parsed.password === ''
    )
  } catch {
    return false
  }
}

export function parseWebSearchPayload(rawText: string, limit: number, token: string): WebSearchResult {
  let payload: unknown
  try {
    payload = JSON.parse(rawText)
  } catch {
    fail('protocol', 'Invalid Devin web search JSON response.')
  }
  const parsed = valibot.safeParse(webPayloadSchema, payload)
  if (!parsed.success) fail('protocol', 'Invalid Devin web search results list.')

  const sources: WebSearchSource[] = []
  let valid = 0
  for (const raw of parsed.output.results) {
    const rowResult = valibot.safeParse(webRowSchema, raw)
    if (!rowResult.success) continue
    const row = rowResult.output
    const url = firstNonEmptyField(row, ['url', 'sourceUrl', 'webUrl', 'link'], 4096, token)
    if (!isSafeWebUrl(url)) continue
    valid += 1
    if (sources.length < limit) {
      sources.push({
        url,
        title: firstNonEmptyField(row, ['title', 'name', 'webTitle'], 512, token),
        snippet: firstNonEmptyField(row, ['snippet', 'summary', 'text', 'content'], 4096, token),
      })
    }
  }

  const content =
    sources.map(source => `${source.title || source.url}\n${source.url}\n${source.snippet}`).join('\n\n') ||
    'No web results.'
  return { content, sources, truncated: valid > limit }
}
