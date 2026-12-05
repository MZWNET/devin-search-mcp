export function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined
}

export function trimLeadingSlashes(text: string): string {
  let start = 0
  while (start < text.length && text[start] === '/') start += 1
  return start === 0 ? text : text.slice(start)
}

export function trimTrailingSlashes(text: string): string {
  let end = text.length
  while (end > 0 && text[end - 1] === '/') end -= 1
  return end === text.length ? text : text.slice(0, end)
}

export function trimSlashes(text: string): string {
  return trimTrailingSlashes(trimLeadingSlashes(text))
}

export function hasControlOrWhitespace(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 32 || code === 127 || text[i].trim().length === 0) return true
  }
  return false
}

export function isAsciiDigits(text: string): boolean {
  if (text.length === 0) return false
  for (let i = 0; i < text.length; i++) {
    if (text[i] < '0' || text[i] > '9') return false
  }
  return true
}
