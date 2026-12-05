import type { WorkspaceSandbox } from '../workspace.ts'
import type { NormalizedCommand } from './schema.ts'
import { fail } from '../../errors.ts'
import { matchGlobPattern } from '../filter/glob.ts'
import { resultMaxLines } from './schema.ts'

export function executeReadFile(sandbox: WorkspaceSandbox, cmd: NormalizedCommand, signal?: AbortSignal): string {
  const scopedRel = sandbox.toScopedRel(cmd.path ?? '/codebase')
  if (scopedRel.length === 0 || !sandbox.isFile(scopedRel)) {
    if (sandbox.isDir(scopedRel)) {
      return 'Path is a directory. Use ls or tree here, then call readfile on a file path.'
    }
    fail('path', 'Path not found in /codebase. Use tree or ls to discover available paths.')
  }
  const start = cmd.start ?? 1
  const end = cmd.end ?? start + 199
  if (end < start || end - start > 399) fail('bounds', 'Read window exceeds 400 lines.')
  const lines = sandbox
    .readTextCached(scopedRel, signal)
    .split('\n')
    .slice(start - 1, end)
  return lines.map((line, i) => `${start + i}: ${line}`).join('\n')
}

export function executeListOrTree(sandbox: WorkspaceSandbox, cmd: NormalizedCommand): string {
  const scopedRel = sandbox.toScopedRel(cmd.path ?? '/codebase')
  if (scopedRel.length > 0 && !sandbox.isDir(scopedRel)) {
    fail('path', 'Directory not found in /codebase.')
  }
  const base = scopedRel.length > 0 ? `/codebase/${scopedRel}/` : '/codebase/'
  const lines: string[] = []
  if (cmd.op === 'ls') {
    const { dirs, files } = sandbox.childrenOf(scopedRel)
    for (const d of dirs) lines.push(`${base}${d}/`)
    for (const f of files) lines.push(`${base}${f}`)
    return lines.join('\n') || '(empty)'
  }

  const maxLevels = cmd.levels ?? 2
  const walk = (rel: string, level: number): void => {
    if (level > maxLevels || lines.length >= resultMaxLines) return
    const { dirs, files } = sandbox.childrenOf(rel)
    const prefix = rel.length > 0 ? `/codebase/${rel}/` : '/codebase/'
    for (const d of dirs) {
      if (lines.length >= resultMaxLines) break
      lines.push(`${prefix}${d}/`)
      walk(rel.length > 0 ? `${rel}/${d}` : d, level + 1)
    }
    for (const f of files) {
      if (lines.length >= resultMaxLines) break
      lines.push(`${prefix}${f}`)
    }
  }
  walk(scopedRel, 1)
  return lines.join('\n') || '(empty)'
}

export function executeGlob(sandbox: WorkspaceSandbox, cmd: NormalizedCommand): { text: string; partial: boolean } {
  const scopedRel = sandbox.toScopedRel(cmd.path ?? '/codebase')
  const pattern = cmd.pattern ?? '*'
  const out: string[] = []
  let partial = false
  for (const file of sandbox.filesUnder(scopedRel)) {
    if (matchGlobPattern(pattern, file)) {
      out.push(`/codebase/${file}`)
      if (out.length >= resultMaxLines) {
        partial = true
        break
      }
    }
  }
  return { text: out.join('\n') || '(no matches)', partial }
}
