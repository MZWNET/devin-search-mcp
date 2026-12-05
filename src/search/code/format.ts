import type { VerifiedSnippet } from '../../sandbox/snippet.ts'
import type { WorkspaceSandbox } from '../../sandbox/workspace.ts'
import type { GroupedFileResult } from '../rerank/scoring.ts'
import type { AnswerReference } from './parser/answer.ts'
import { Buffer } from 'node:buffer'
import { DevinError } from '../../errors.ts'
import { verifySnippet } from '../../sandbox/snippet.ts'
import { sandboxLimits } from '../../sandbox/workspace.ts'

export function verifyReferences(
  sandbox: WorkspaceSandbox,
  refs: readonly AnswerReference[],
  signal?: AbortSignal,
): VerifiedSnippet[] {
  const verified: VerifiedSnippet[] = []
  let bytes = 0
  for (const ref of refs) {
    try {
      const snippet = verifySnippet(sandbox, ref.path, ref.start, ref.end, signal)
      bytes += Buffer.byteLength(snippet.rawContent, 'utf8')
      if (bytes > sandboxLimits.maxSnippetBytes) break
      verified.push(snippet)
    } catch (error) {
      if (error instanceof DevinError && error.code === 'cancelled') throw error
    }
  }
  return verified
}

export function formatSearchOutput(input: {
  files: readonly GroupedFileResult[]
  partial: boolean
  rgPatterns: readonly string[]
  rerankEngine: string
  turnsUsed: number
  totalVerifiedFiles: number
  elapsedMs: number
  treeDepth: number
  fellBack: boolean
  rerankNote?: string
}): string {
  const sections = input.files.map(file => {
    const scoreTag = file.score === undefined ? '' : ` (relevance: ${file.score.toFixed(2)})`
    const body = file.ranges.map(range => range.numberedContent).join('\n...\n')
    return `${file.relativePath}${scoreTag}\n${body}`
  })

  const emptyNote = input.partial
    ? 'No verified matches in scanned portions. Search was partial; narrow subPath or adjust query.'
    : 'No relevant files found in the examined scope.'
  const parts = [sections.length > 0 ? sections.join('\n\n') : emptyNote]
  if (input.rgPatterns.length > 0) parts.push(`Suggested rg patterns: ${input.rgPatterns.slice(0, 8).join(' | ')}`)
  if (input.rerankNote !== undefined) parts.push(`[note] ${input.rerankNote}`)
  const depthNote = input.fellBack ? `, treeDepth=${input.treeDepth} (auto-reduced)` : ''
  parts.push(
    `[meta] turns=${input.turnsUsed}, files=${input.files.length}/${input.totalVerifiedFiles}, rerank=${input.rerankEngine}, elapsed=${input.elapsedMs}ms${depthNote}`,
  )
  return parts.join('\n\n')
}
