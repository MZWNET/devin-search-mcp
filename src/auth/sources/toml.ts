import { hasControlOrWhitespace, nonEmpty } from '../../shared/text.ts'

const tomlTokenFieldSet = new Set([
  'api_key',
  'apiKey',
  'devin_api_key',
  'devinApiKey',
  'windsurf_api_key',
  'windsurfApiKey',
  'access_token',
  'accessToken',
  'token',
])

function parseTomlStringValue(rawRight: string): string | undefined {
  const right = rawRight.trimStart()
  if (right.startsWith('"') || right.startsWith("'")) {
    const quote = right[0]
    const closeIdx = right.indexOf(quote, 1)
    return closeIdx > 1 ? nonEmpty(right.slice(1, closeIdx)) : undefined
  }
  const commentIdx = right.indexOf('#')
  const rawValue = (commentIdx >= 0 ? right.slice(0, commentIdx) : right).trim()
  return rawValue.length > 0 && !hasControlOrWhitespace(rawValue) ? rawValue : undefined
}

function findFallbackTomlToken(text: string): string | undefined {
  const normalized = text
    .replaceAll('\r', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('\t', ' ')
    .replaceAll('"', ' ')
    .replaceAll("'", ' ')
  for (const part of normalized.split(' ')) {
    if (part.startsWith('sk-') && part.length > 3) return part
    if (part.startsWith('devin-session-token$') && part.length > 'devin-session-token$'.length) return part
  }
  return undefined
}

export function extractTokenFromToml(text: string): string | undefined {
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    if (!tomlTokenFieldSet.has(key)) continue
    const value = parseTomlStringValue(line.slice(eqIdx + 1))
    if (value !== undefined) return value
  }
  return findFallbackTomlToken(text)
}
