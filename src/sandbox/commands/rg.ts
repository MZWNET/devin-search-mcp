import type { WorkspaceSandbox } from '../workspace.ts'
import type { NormalizedCommand } from './schema.ts'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import process from 'node:process'
import { promisify } from 'node:util'
import { DevinError, fail } from '../../errors.ts'
import { checkAborted } from '../../shared/abort.ts'
import { isAsciiDigits } from '../../shared/text.ts'
import { matchesIncludeExclude } from '../filter/glob.ts'
import { isNonFatalReadError } from '../workspace.ts'
import { resultMaxLines } from './schema.ts'

const execFileAsync = promisify(execFile)

function parseRgMatchLine(line: string): { filePath: string; lineNum: string; text: string } | undefined {
  let colon = line.indexOf(':', line.length > 1 && line[1] === ':' ? 2 : 1)
  while (colon >= 0) {
    const nextColon = line.indexOf(':', colon + 1)
    if (nextColon < 0) return undefined
    const lineNum = line.slice(colon + 1, nextColon)
    if (isAsciiDigits(lineNum)) {
      return { filePath: line.slice(0, colon), lineNum, text: line.slice(nextColon + 1) }
    }
    colon = nextColon
  }
  return undefined
}

function compileSearchMatcher(pattern: string): (line: string) => boolean {
  try {
    const regex = new RegExp(pattern, pattern === pattern.toLowerCase() ? 'i' : '')
    return line => regex.test(line)
  } catch {
    return line => line.includes(pattern)
  }
}

function buildRgArgs(sandbox: WorkspaceSandbox, pattern: string, targetAbs: string, cmd: NormalizedCommand): string[] {
  const args = [
    '--no-config',
    '--no-follow',
    '--color=never',
    '--line-number',
    '--no-heading',
    '--max-count=50',
    '--smart-case',
    '--glob',
    '!.git/**',
    '--glob',
    '!node_modules/**',
    '--glob',
    '!dist/**',
    '--glob',
    '!build/**',
    '--glob',
    '!coverage/**',
    '--glob',
    '!.venv/**',
    '--glob',
    '!target/**',
  ]
  for (const patternGlob of sandbox.excludePaths) args.push('--glob', `!${patternGlob}`)
  for (const glob of cmd.include ?? []) args.push('--glob', glob)
  for (const glob of cmd.exclude ?? []) args.push('--glob', `!${glob}`)
  args.push('--', pattern, targetAbs)
  return args
}

function filterRgStdout(sandbox: WorkspaceSandbox, stdout: string): string {
  const filtered: string[] = []
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.length === 0) continue
    const parsed = parseRgMatchLine(line)
    if (parsed === undefined) continue
    const scoped = sandbox.toScopedFromAbsolute(parsed.filePath)
    // Re-check against sandbox allowlist so ripgrep never exposes ignored or secret files
    if (scoped === undefined) continue
    filtered.push(`/codebase/${scoped}:${parsed.lineNum}: ${parsed.text}`)
    if (filtered.length >= resultMaxLines) break
  }
  return filtered.join('\n') || '(no matches)'
}

function collectFileMatches(
  sandbox: WorkspaceSandbox,
  file: string,
  matcher: (line: string) => boolean,
  out: string[],
  signal?: AbortSignal,
): { stop: boolean; partial: boolean } {
  let text: string
  try {
    text = sandbox.readTextCached(file, signal)
  } catch (error) {
    if (isNonFatalReadError(error)) return { stop: false, partial: false }
    if (error instanceof DevinError && error.message.startsWith('Total file read budget')) {
      return { stop: true, partial: true }
    }
    throw error
  }
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!matcher(lines[i])) continue
    out.push(`/codebase/${file}:${i + 1}: ${lines[i]}`)
    if (out.length >= resultMaxLines) return { stop: true, partial: true }
  }
  return { stop: false, partial: false }
}

function executeRgFallback(
  sandbox: WorkspaceSandbox,
  pattern: string,
  cmd: NormalizedCommand,
  signal?: AbortSignal,
): { text: string; partial: boolean } {
  const scopedRel = sandbox.toScopedRel(cmd.path ?? '/codebase')
  const matcher = compileSearchMatcher(pattern)
  const out: string[] = []
  let partial = false
  for (const file of sandbox.filesUnder(scopedRel)) {
    if (!matchesIncludeExclude(file, cmd.include, cmd.exclude)) continue
    const step = collectFileMatches(sandbox, file, matcher, out, signal)
    if (step.partial) partial = true
    if (step.stop) break
  }
  return { text: out.join('\n') || '(no matches)', partial }
}

async function executeRgProcess(
  sandbox: WorkspaceSandbox,
  rgBinary: string,
  pattern: string,
  targetAbs: string,
  cmd: NormalizedCommand,
  signal?: AbortSignal,
): Promise<{ text: string; partial: boolean }> {
  try {
    const { stdout } = await execFileAsync(rgBinary, buildRgArgs(sandbox, pattern, targetAbs, cmd), {
      encoding: 'utf8',
      timeout: 20_000,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      env: { ...process.env, RIPGREP_CONFIG_PATH: '' },
    })
    return { text: filterRgStdout(sandbox, stdout), partial: false }
  } catch (error) {
    checkAborted(signal)
    const err = error as { code?: unknown; stderr?: unknown }
    if (err.code === 1) return { text: '(no matches)', partial: false }
    if (typeof err.stderr === 'string' && err.stderr.trim().length > 0) {
      return { text: `rg error: ${err.stderr.trim()}`, partial: false }
    }
    return executeRgFallback(sandbox, pattern, cmd, signal)
  }
}

export async function executeSandboxedRg(
  sandbox: WorkspaceSandbox,
  rgBinary: string | undefined,
  cmd: NormalizedCommand,
  signal?: AbortSignal,
): Promise<{ text: string; partial: boolean }> {
  const pattern = cmd.pattern ?? ''
  if (pattern.length === 0) fail('bounds', 'rg command requires a nonempty pattern.')
  const { scopedRel, absolutePath } = sandbox.resolveTargetAbsolute(cmd.path ?? '/codebase')
  if (rgBinary !== undefined && fs.existsSync(absolutePath)) {
    return executeRgProcess(sandbox, rgBinary, pattern, absolutePath, cmd, signal)
  }
  return executeRgFallback(
    sandbox,
    pattern,
    { ...cmd, path: scopedRel.length > 0 ? `/codebase/${scopedRel}` : '/codebase' },
    signal,
  )
}
