import path from 'node:path'
import { trimLeadingSlashes, trimSlashes } from '../../shared/text.ts'

export function matchesGlobOrDescendant(sub: string, glob: string): boolean {
  return path.posix.matchesGlob(sub, glob) || path.posix.matchesGlob(sub, `${glob}/**`)
}

export function matchGlobPattern(pattern: string, relPath: string): boolean {
  const cleaned = trimSlashes(pattern.replaceAll('\\', '/'))
  if (cleaned.length === 0) return false
  const target = trimLeadingSlashes(relPath.replaceAll('\\', '/'))

  if (cleaned.includes('/')) {
    if (matchesGlobOrDescendant(target, cleaned)) return true
    return cleaned.startsWith('**/') && matchesGlobOrDescendant(target, cleaned.slice(3))
  }

  return target.split('/').some(segment => path.posix.matchesGlob(segment, cleaned))
}

export function isExcludedByPatterns(relPath: string, patterns: readonly string[]): boolean {
  const cleaned = trimLeadingSlashes(relPath)
  return patterns.some(pattern => matchGlobPattern(pattern, cleaned))
}

export function matchesIncludeExclude(
  relPath: string,
  include?: readonly string[],
  exclude?: readonly string[],
): boolean {
  if (include !== undefined && !include.some(glob => matchGlobPattern(glob, relPath))) return false
  if (exclude !== undefined && exclude.some(glob => matchGlobPattern(glob, relPath))) return false
  return true
}
