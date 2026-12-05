const stopWords = new Set([
  'the',
  'and',
  'with',
  'from',
  'into',
  'where',
  'what',
  'when',
  'which',
  'that',
  'this',
  'these',
  'those',
  'about',
  'logic',
  'handle',
  'handled',
  'used',
  'using',
  'there',
  'their',
  'your',
  'need',
  'show',
  'files',
  'file',
  'code',
  'repo',
  'repository',
  'project',
  'flow',
  'implement',
  'implementation',
  'search',
  'find',
  'does',
  'have',
  'been',
  'how',
])

const tokenExtraChars = new Set(['_', '$', '.', '/', '-'])

function isTokenChar(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || tokenExtraChars.has(ch)
}

function splitQueryTokens(query: string): string[] {
  const tokens: string[] = []
  let start = -1
  for (let i = 0; i <= query.length; i++) {
    const inside = i < query.length && isTokenChar(query[i])
    if (inside && start < 0) {
      start = i
    } else if (!inside && start >= 0) {
      const token = query.slice(start, i)
      if (token.length >= 2) tokens.push(token)
      start = -1
    }
  }
  return tokens
}

function splitCamelParts(token: string): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 1; i < token.length; i++) {
    const prev = token[i - 1]
    const curr = token[i]
    if (prev >= 'a' && prev <= 'z' && curr >= 'A' && curr <= 'Z') {
      parts.push(token.slice(start, i))
      start = i
    }
  }
  if (start < token.length) parts.push(token.slice(start))
  return parts
}

export function extractQueryTerms(query: string): string[] {
  const rawTokens = splitQueryTokens(query)
  const terms = new Set<string>()
  for (const token of rawTokens) {
    const lower = token.toLowerCase()
    if (!stopWords.has(lower) && lower.length >= 3) terms.add(token)
    for (const part of splitCamelParts(token)) {
      const partLower = part.toLowerCase()
      if (partLower.length >= 3 && !stopWords.has(partLower)) terms.add(part)
    }
  }
  return [...terms].slice(0, 8)
}
