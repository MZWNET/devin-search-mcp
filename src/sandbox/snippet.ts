import type { WorkspaceSandbox } from './workspace.ts'
import { fail } from '../errors.ts'

export interface VerifiedSnippet {
  virtualPath: string
  relativePath: string
  startLine: number
  endLine: number
  numberedContent: string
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

  const rawLines = sandbox.readTextCached(scopedRel, signal).split('\n')
  const lines = rawLines.length > 1 && rawLines.at(-1) === '' ? rawLines.slice(0, -1) : rawLines
  if (startLine > lines.length) fail('bounds', `Start line ${startLine} exceeds file length (${lines.length}).`)
  const clampedEnd = Math.min(endLine, startLine + 399, lines.length)
  const slice = lines.slice(startLine - 1, clampedEnd)
  const numberedContent = slice.map((line, index) => `${startLine + index}: ${line}`).join('\n')

  return {
    virtualPath: `/codebase/${scopedRel}`,
    relativePath: scopedRel,
    startLine,
    endLine: clampedEnd,
    numberedContent,
  }
}
