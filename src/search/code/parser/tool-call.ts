import { extractBalancedJsonObject, isAsciiLetter, parseJsonWithRepair, skipWhitespace } from './json-repair.ts'

export type ParsedToolCall =
  | { kind: 'none' }
  | { kind: 'malformed'; raw: string }
  | { kind: 'call'; thinking: string; name: string; args: Record<string, unknown> }

const toolCallsMarker = '[TOOL_CALLS]'
const argsSuffix = '[ARGS]'

function isValidToolName(name: string): boolean {
  if (name.length === 0 || name.length > 64) return false
  for (let i = 0; i < name.length; i++) {
    const ch = name[i]
    if (!isAsciiLetter(ch) && ch !== '_') return false
  }
  return true
}

function salvageCommandEntry(raw: string, key: string): Record<string, unknown> | undefined {
  const keyToken = `"${key}"`
  const keyIdx = raw.indexOf(keyToken)
  if (keyIdx < 0) return undefined
  const colonIdx = skipWhitespace(raw, keyIdx + keyToken.length)
  if (raw[colonIdx] !== ':') return undefined
  const braceIdx = skipWhitespace(raw, colonIdx + 1)
  if (raw[braceIdx] !== '{') return undefined
  const snippet = extractBalancedJsonObject(raw.slice(braceIdx))
  return snippet.endsWith('}') ? parseJsonWithRepair(snippet) : undefined
}

function salvageRestrictedExecArgs(raw: string): Record<string, unknown> | undefined {
  const recovered: Record<string, unknown> = {}
  for (let i = 1; i <= 19; i++) {
    const key = `command${i}`
    const parsed = salvageCommandEntry(raw, key)
    if (parsed !== undefined) recovered[key] = parsed
  }
  return Object.keys(recovered).length > 0 ? recovered : undefined
}

export function parseToolCallFromText(input: string): ParsedToolCall {
  const cleaned = input.replaceAll('</s>', '')
  const markerIndex = cleaned.indexOf(toolCallsMarker)
  if (markerIndex < 0) return { kind: 'none' }

  const rest = cleaned.slice(markerIndex + toolCallsMarker.length).trim()
  const braceIdx = rest.indexOf('{')
  if (braceIdx <= 0) return { kind: 'malformed', raw: rest }

  const rawHeader = rest.slice(0, braceIdx).trim()
  const name = rawHeader.endsWith(argsSuffix) ? rawHeader.slice(0, -argsSuffix.length).trim() : rawHeader
  if (!isValidToolName(name)) return { kind: 'malformed', raw: rest }

  const body = rest.slice(braceIdx)
  const objectSlice = extractBalancedJsonObject(body)
  const args =
    parseJsonWithRepair(objectSlice) ?? (name === 'restricted_exec' ? salvageRestrictedExecArgs(body) : undefined)
  if (args === undefined) return { kind: 'malformed', raw: body }

  return {
    kind: 'call',
    thinking: cleaned.slice(0, markerIndex).trim(),
    name,
    args,
  }
}
