import type { WorkspaceSandbox } from './workspace.ts'
import path from 'node:path'
import { fail } from '../errors.ts'

export interface VerifiedSnippet {
  virtualPath: string
  relativePath: string
  startLine: number
  endLine: number
  nodeName: string
  numberedContent: string
  rawContent: string
}

const symbolModifiers = new Set(['export', 'default', 'async', 'pub'])
const symbolKeywords = new Set([
  'function',
  'class',
  'interface',
  'type',
  'enum',
  'const',
  'let',
  'def',
  'fn',
  'struct',
  'impl',
])

function extractDeclaredSymbol(line: string): string | undefined {
  const words = line.trim().split(' ').filter(Boolean)
  let index = 0
  while (index < words.length && symbolModifiers.has(words[index])) index += 1
  if (index >= words.length - 1 || !symbolKeywords.has(words[index])) return undefined
  const candidate = words[index + 1]
  let end = 0
  while (end < candidate.length) {
    const ch = candidate[end]
    const isAlpha = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$'
    const isDigit = ch >= '0' && ch <= '9'
    if (isAlpha || (end > 0 && isDigit)) end += 1
    else break
  }
  return end > 0 ? candidate.slice(0, end) : undefined
}

function inferSymbolName(lines: readonly string[], startLine: number): string | undefined {
  const from = Math.max(0, startLine - 5)
  const to = Math.min(lines.length - 1, startLine + 3)
  for (let i = startLine - 1; i >= from; i--) {
    const match = extractDeclaredSymbol(lines[i])
    if (match !== undefined) return match
  }
  for (let i = startLine; i <= to; i++) {
    const match = extractDeclaredSymbol(lines[i])
    if (match !== undefined) return match
  }
  return undefined
}

export function verifySnippet(
  sandbox: WorkspaceSandbox,
  virtualPath: string,
  startLine: number,
  endLine: number,
  signal?: AbortSignal,
): VerifiedSnippet {
  const scopedRel = sandbox.toScopedRel(virtualPath)
  if (!sandbox.isFile(scopedRel)) fail('path', `Path is excluded or outside search scope: ${virtualPath}`)
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) {
    fail('bounds', 'Invalid snippet line range.')
  }
  if (endLine - startLine > 399) fail('bounds', 'Answer range exceeds 400 lines.')

  const rawLines = sandbox.readTextCached(scopedRel, signal).split('\n')
  const lines = rawLines.length > 1 && rawLines.at(-1) === '' ? rawLines.slice(0, -1) : rawLines
  if (startLine > lines.length) fail('bounds', `Start line ${startLine} exceeds file length (${lines.length}).`)
  const clampedEnd = Math.min(endLine, lines.length)
  const slice = lines.slice(startLine - 1, clampedEnd)
  const numberedContent = slice.map((line, index) => `${startLine + index}: ${line}`).join('\n')
  const rawContent = slice.join('\n')

  return {
    virtualPath: `/codebase/${scopedRel}`,
    relativePath: scopedRel,
    startLine,
    endLine: clampedEnd,
    nodeName: inferSymbolName(lines, startLine) ?? path.basename(scopedRel),
    numberedContent,
    rawContent,
  }
}
