import type { MQueryCandidateItem } from '../../protocol/rpc/rerank.ts'
import type { VerifiedSnippet } from '../../sandbox/snippet.ts'
import path from 'node:path'

export type RerankMode = 'auto' | 'mquery' | 'embeddings' | 'off'
export type RerankEngine = 'mquery' | 'embeddings' | 'local' | 'off'

export interface GroupedFileResult {
  virtualPath: string
  relativePath: string
  nodeName: string
  ranges: VerifiedSnippet[]
  initialRank: number
  score?: number
}

export interface RerankResult {
  files: GroupedFileResult[]
  engine: RerankEngine
  note?: string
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
const lockQueryKeywords = new Set(['lock', 'lockfile', 'snapshot', 'migration', 'sql', 'fixture', 'mock', 'example'])
const testQueryKeywords = new Set(['test', 'tests', 'spec', 'vitest', 'jest', 'mock'])

function extractWords(text: string): string[] {
  const words: string[] = []
  let start = -1
  const lower = text.toLowerCase()
  for (let i = 0; i <= lower.length; i++) {
    const ch = lower[i] ?? ''
    const isWordChar = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '_'
    if (isWordChar && start < 0) {
      start = i
    } else if (!isWordChar && start >= 0) {
      words.push(lower.slice(start, i))
      start = -1
    }
  }
  return words
}

function queryHasAnyWord(query: string, keywords: ReadonlySet<string>): boolean {
  return extractWords(query).some(word => keywords.has(word))
}

export function groupVerifiedSnippets(snippets: readonly VerifiedSnippet[]): GroupedFileResult[] {
  const byFile = new Map<string, GroupedFileResult>()
  for (const snippet of snippets) {
    const existing = byFile.get(snippet.relativePath)
    if (existing !== undefined) {
      existing.ranges.push(snippet)
    } else {
      byFile.set(snippet.relativePath, {
        virtualPath: snippet.virtualPath,
        relativePath: snippet.relativePath,
        nodeName: snippet.nodeName,
        ranges: [snippet],
        initialRank: byFile.size,
      })
    }
  }
  return [...byFile.values()]
}

function isTestFilePath(dirs: readonly string[], baseName: string): boolean {
  if (dirs.some(dir => testDirs.has(dir))) return true
  const stem = path.posix.parse(baseName).name
  return stem.endsWith('.test') || stem.endsWith('.spec')
}

function noisePenalty(relativePath: string, query: string): number {
  const lowerPath = relativePath.toLowerCase()
  const baseName = path.posix.basename(lowerPath)
  const parts = lowerPath.split('/')
  const dirs = parts.slice(0, -1)

  if (!queryHasAnyWord(query, lockQueryKeywords)) {
    if (lockfileNames.has(baseName)) return 0.25
    if (dirs.some(dir => noiseDirs.has(dir)) || noiseExtensions.some(ext => baseName.endsWith(ext))) return 0.15
  }
  if (!queryHasAnyWord(query, testQueryKeywords) && isTestFilePath(dirs, baseName)) return 0.08
  return 0
}

export function normalizeScores(rawScores: readonly number[]): number[] {
  if (rawScores.length === 0) return []
  let min = rawScores[0]
  let max = rawScores[0]
  for (const score of rawScores) {
    if (score < min) min = score
    if (score > max) max = score
  }
  const span = max - min
  if (span < 1e-6) return rawScores.map(() => 0.5)
  return rawScores.map(score => (score - min) / span)
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

export function toCandidateItem(file: GroupedFileResult): MQueryCandidateItem {
  const first = file.ranges[0]
  const last = file.ranges.at(-1) ?? first
  const combined = file.ranges
    .map(range => range.rawContent)
    .join('\n...\n')
    .slice(0, 2400)
  return {
    relativePath: file.relativePath,
    nodeName: file.nodeName,
    startLine: first.startLine,
    endLine: last.endLine,
    snippet: combined,
  }
}

export function rankByScores(
  files: readonly GroupedFileResult[],
  normalizedSemantic: readonly number[],
  semanticWeight: number,
  query: string,
): GroupedFileResult[] {
  const count = files.length
  return files
    .map((file, index) => {
      const rankPrior = count > 1 ? 1 - file.initialRank / (count - 1) : 1
      const semantic = normalizedSemantic[index] ?? rankPrior
      const score =
        semanticWeight * semantic + (1 - semanticWeight) * rankPrior - noisePenalty(file.relativePath, query)
      return { ...file, score }
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.initialRank - b.initialRank)
}
