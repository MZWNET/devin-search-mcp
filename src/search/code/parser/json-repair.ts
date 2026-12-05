import * as valibot from 'valibot'

const recordSchema = valibot.record(valibot.string(), valibot.unknown())

function parsePlainObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = valibot.safeParse(recordSchema, JSON.parse(text))
    return parsed.success ? parsed.output : undefined
  } catch {
    return undefined
  }
}

export function isAsciiLetter(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function isIdentStart(ch: string): boolean {
  return isAsciiLetter(ch) || ch === '_' || ch === '$'
}

function isIdentChar(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch) || ch === '-'
}

function isValidIdent(text: string): boolean {
  if (text.length === 0 || !isIdentStart(text[0])) return false
  for (let i = 1; i < text.length; i++) {
    if (!isIdentChar(text[i])) return false
  }
  return true
}

function isSignedDigits(text: string): boolean {
  if (text.length === 0) return false
  const start = text[0] === '-' ? 1 : 0
  if (start >= text.length) return false
  for (let i = start; i < text.length; i++) {
    if (!isDigit(text[i])) return false
  }
  return true
}

export function skipWhitespace(text: string, index: number): number {
  let cursor = index
  while (cursor < text.length && text[cursor].trim().length === 0) cursor += 1
  return cursor
}

function scanStringLiteralEnd(raw: string, openQuote: number): number {
  let escaped = false
  for (let i = openQuote + 1; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) escaped = false
    else if (ch === '\\') escaped = true
    else if (ch === '"') return i
  }
  return -1
}

export function extractBalancedJsonObject(raw: string): string {
  let depth = 0
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '"') {
      const endQuote = scanStringLiteralEnd(raw, i)
      if (endQuote < 0) return raw
      i = endQuote
      continue
    }
    if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) return raw.slice(0, i + 1)
    }
  }
  return raw
}

function tryRepairCollapsedNumeric(text: string, quoteIdx: number): { text: string; nextIndex: number } | undefined {
  let end = quoteIdx + 1
  while (end < text.length) {
    const ch = text[end]
    if (ch === '"' || ch === '\n' || ch === '\r') return undefined
    if (ch === ',' || ch === '}') break
    end += 1
  }
  if (end >= text.length) return undefined

  const candidate = text.slice(quoteIdx + 1, end).trimEnd()
  const underscoreIdx = candidate.lastIndexOf('_')
  if (underscoreIdx <= 0) return undefined

  const key = candidate.slice(0, underscoreIdx)
  const value = candidate.slice(underscoreIdx + 1)
  if (!isValidIdent(key) || !isSignedDigits(value)) return undefined

  const mapped = key === 'start' ? 'start_line' : key === 'end' ? 'end_line' : key
  return { text: `"${mapped}": ${value}`, nextIndex: end }
}

function tryRepairUnquotedKey(text: string, startIdx: number): { text: string; nextIndex: number } | undefined {
  if (startIdx >= text.length || !isIdentStart(text[startIdx])) return undefined
  let end = startIdx + 1
  while (end < text.length && isIdentChar(text[end])) end += 1
  const key = text.slice(startIdx, end)
  const afterKey = text[end] === '"' ? end + 1 : end
  const colonIdx = skipWhitespace(text, afterKey)
  if (text[colonIdx] !== ':') return undefined
  return { text: `"${key}":`, nextIndex: colonIdx + 1 }
}

function repairMemberKeys(input: string): string {
  let out = ''
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '"') {
      const endQuote = scanStringLiteralEnd(input, i)
      const end = endQuote < 0 ? input.length : endQuote + 1
      out += input.slice(i, end)
      i = end
      continue
    }
    out += ch
    i += 1
    if (ch !== '{' && ch !== ',') continue

    const wsEnd = skipWhitespace(input, i)
    out += input.slice(i, wsEnd)
    i = wsEnd
    if (i >= input.length) break

    const repaired = input[i] === '"' ? tryRepairCollapsedNumeric(input, i) : tryRepairUnquotedKey(input, i)
    if (repaired !== undefined) {
      out += repaired.text
      i = repaired.nextIndex
    }
  }
  return out
}

function stripTrailingCommas(input: string): string {
  let out = ''
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '"') {
      const endQuote = scanStringLiteralEnd(input, i)
      const end = endQuote < 0 ? input.length : endQuote + 1
      out += input.slice(i, end)
      i = end
      continue
    }
    if (ch === ',') {
      const next = skipWhitespace(input, i + 1)
      if (input[next] === '}' || input[next] === ']') {
        i += 1
        continue
      }
    }
    out += ch
    i += 1
  }
  return out
}

export function parseJsonWithRepair(input: string): Record<string, unknown> | undefined {
  return parsePlainObject(input) ?? parsePlainObject(stripTrailingCommas(repairMemberKeys(input)))
}
