import type { VerifiedSnippet } from '../../sandbox/snippet.ts'
import path from 'node:path'

export interface GroupedFileResult {
  virtualPath: string
  relativePath: string
  ranges: VerifiedSnippet[]
}

const lockfileNames = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'cargo.lock',
  'uv.lock',
  'devenv.lock',
  'flake.lock',
])
const noiseDirs = new Set(['migrations', 'deploy', '__snapshots__', 'fixtures'])
const noiseExtensions = ['.snap', '.sql', '.example'] as const
const testDirs = new Set(['test', 'tests', '__tests__'])
const noiseExemptKeywords = new Set(['lock', 'lockfile', 'snapshot', 'migration', 'sql', 'fixture', 'mock', 'example'])
const testKeywords = new Set(['test', 'tests', 'spec', 'vitest', 'jest', 'mock'])

function extractQueryWords(query: string): Set<string> {
  const words = new Set<string>()
  let start = -1
  const lower = query.toLowerCase()
  for (let i = 0; i <= lower.length; i++) {
    const ch = lower[i] ?? ''
    const isWordChar = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '_'
    if (isWordChar && start < 0) {
      start = i
    } else if (!isWordChar && start >= 0) {
      words.add(lower.slice(start, i))
      start = -1
    }
  }
  return words
}

function hasAnyKeyword(words: ReadonlySet<string>, keywords: ReadonlySet<string>): boolean {
  for (const word of words) {
    if (keywords.has(word)) return true
  }
  return false
}

function isTestFilePath(dirs: readonly string[], baseName: string): boolean {
  if (dirs.some(dir => testDirs.has(dir))) return true
  const stem = path.posix.parse(baseName).name
  return stem.endsWith('.test') || stem.endsWith('.spec')
}

function noiseTier(relativePath: string, queryWords: ReadonlySet<string>): number {
  const lowerPath = relativePath.toLowerCase()
  const baseName = path.posix.basename(lowerPath)
  const dirs = lowerPath.split('/').slice(0, -1)

  if (!hasAnyKeyword(queryWords, noiseExemptKeywords)) {
    if (lockfileNames.has(baseName)) return 3
    if (dirs.some(dir => noiseDirs.has(dir)) || noiseExtensions.some(ext => baseName.endsWith(ext))) return 2
  }
  if (!hasAnyKeyword(queryWords, testKeywords) && isTestFilePath(dirs, baseName)) return 1
  return 0
}

export function groupAndRankFiles(snippets: readonly VerifiedSnippet[], query: string): GroupedFileResult[] {
  const queryWords = extractQueryWords(query)
  const byFile = new Map<string, GroupedFileResult>()
  for (const snippet of snippets) {
    const existing = byFile.get(snippet.relativePath)
    if (existing !== undefined) {
      existing.ranges.push(snippet)
    } else {
      byFile.set(snippet.relativePath, {
        virtualPath: snippet.virtualPath,
        relativePath: snippet.relativePath,
        ranges: [snippet],
      })
    }
  }

  return [...byFile.values()]
    .map((file, initialRank) => ({
      file,
      initialRank,
      tier: noiseTier(file.relativePath, queryWords),
    }))
    .sort((a, b) => a.tier - b.tier || a.initialRank - b.initialRank)
    .map(entry => entry.file)
}
