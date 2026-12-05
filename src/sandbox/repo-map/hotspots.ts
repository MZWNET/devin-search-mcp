import type { WorkspaceSandbox } from '../workspace.ts'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'

function collectRgHitFiles(sandbox: WorkspaceSandbox, terms: readonly string[], rgPath: string): Map<string, number> {
  const hits = new Map<string, number>()
  const baseAbs = sandbox.resolveTargetAbsolute('/codebase').absolutePath
  for (const term of terms.slice(0, 5)) {
    try {
      const stdout = execFileSync(
        rgPath,
        ['-l', '--fixed-strings', '--smart-case', '--max-count=1', '--', term, baseAbs],
        {
          encoding: 'utf8',
          timeout: 1500,
          maxBuffer: 1024 * 1024,
          env: { ...process.env, RIPGREP_CONFIG_PATH: '' },
        },
      )
      for (const line of stdout.split('\n').slice(0, 25)) {
        const trimmed = line.trim()
        if (trimmed.length === 0) continue
        const scoped = sandbox.toScopedFromAbsolute(trimmed)
        if (scoped !== undefined) hits.set(scoped, (hits.get(scoped) ?? 0) + 1)
      }
    } catch {
      // Non-zero exit (no match) or timeout does not break repo map generation
    }
  }
  return hits
}

function scoreCandidateFile(relPath: string, terms: readonly string[], contentHits: number): number {
  const lowerPath = relPath.toLowerCase()
  const baseName = path.posix.basename(lowerPath)
  const stem = path.posix.parse(baseName).name
  let score = contentHits * 8
  for (const term of terms) {
    const lower = term.toLowerCase()
    if (lower === stem || lower === baseName) score += 10
    else if (baseName.includes(lower)) score += 5
    else if (lowerPath.includes(lower)) score += 3
  }
  return score
}

export function buildHotspotAnchors(sandbox: WorkspaceSandbox, terms: readonly string[], rgPath?: string): string {
  if (terms.length === 0) return ''

  const rgHits = rgPath === undefined ? new Map<string, number>() : collectRgHitFiles(sandbox, terms, rgPath)
  const rankedFiles = sandbox.files
    .map(rel => ({ rel, score: scoreCandidateFile(rel, terms, rgHits.get(rel) ?? 0) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel))
    .slice(0, 6)

  if (rankedFiles.length === 0) return ''

  const hotDirs = new Set<string>()
  for (const item of rankedFiles) {
    const dir = path.posix.dirname(item.rel)
    if (dir !== '.') hotDirs.add(dir)
  }

  const lines = [
    ...rankedFiles.map(item => `- /codebase/${item.rel}`),
    ...(hotDirs.size > 0
      ? [
          `Hotspot directories: ${[...hotDirs]
            .slice(0, 4)
            .map(d => `/codebase/${d}`)
            .join(', ')}`,
        ]
      : []),
    `Query terms: ${terms.join(', ')}`,
  ]
  return lines.join('\n')
}
