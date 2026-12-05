import fs from 'node:fs'
import path from 'node:path'
import { trimLeadingSlashes } from '../../shared/text.ts'
import { matchesGlobOrDescendant } from './glob.ts'

export interface GitignoreRule {
  base: string
  pattern: string
  anchored: boolean
  negated: boolean
  dirOnly: boolean
}

function parseSingleRule(base: string, rawLine: string): GitignoreRule | undefined {
  let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
  if (line.trim().length === 0 || line.trimStart().startsWith('#')) return undefined

  const negated = line.startsWith('!')
  if (negated) line = line.slice(1)

  const dirOnly = line.endsWith('/')
  if (dirOnly) line = line.slice(0, -1)
  if (line.length === 0) return undefined

  const anchored = line.startsWith('/') || line.includes('/')
  const pattern = line.startsWith('/') ? trimLeadingSlashes(line) : line
  if (pattern.length === 0) return undefined

  return { base, pattern, anchored, negated, dirOnly }
}

function parseGitignoreRules(base: string, text: string): GitignoreRule[] {
  const rules: GitignoreRule[] = []
  for (const rawLine of text.split('\n')) {
    const rule = parseSingleRule(base, rawLine)
    if (rule !== undefined) rules.push(rule)
  }
  return rules
}

function relativeToBase(base: string, rel: string): string | undefined {
  if (base.length === 0) return rel
  if (rel === base) return ''
  if (rel.startsWith(`${base}/`)) return rel.slice(base.length + 1)
  return undefined
}

function matchesRule(rule: GitignoreRule, sub: string, isDir: boolean): boolean {
  const globs = rule.anchored ? [rule.pattern] : [rule.pattern, `**/${rule.pattern}`]
  if (rule.dirOnly && !isDir) {
    return globs.some(glob => path.posix.matchesGlob(sub, `${glob}/**`))
  }
  return globs.some(glob => matchesGlobOrDescendant(sub, glob))
}

export function isGitIgnored(rules: readonly GitignoreRule[], rel: string, isDir = false): boolean {
  let ignored = false
  for (const rule of rules) {
    const sub = relativeToBase(rule.base, rel)
    if (sub === undefined) continue
    if (matchesRule(rule, sub, isDir)) ignored = !rule.negated
  }
  return ignored
}

export function loadDirGitignore(
  dirAbs: string,
  relDir: string,
  parentRules: readonly GitignoreRule[],
  maxBytes: number,
): GitignoreRule[] {
  const ignoreFile = path.join(dirAbs, '.gitignore')
  try {
    const stat = fs.lstatSync(ignoreFile)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes) {
      return [...parentRules]
    }
    const text = fs.readFileSync(ignoreFile, 'utf8')
    return [...parentRules, ...parseGitignoreRules(relDir, text)]
  } catch {
    return [...parentRules]
  }
}
