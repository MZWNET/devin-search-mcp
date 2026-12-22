import type { GitignoreRule } from './filter/gitignore.ts'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { DevinError, fail } from '../errors.ts'
import { checkAborted } from '../shared/abort.ts'
import { trimLeadingSlashes, trimSlashes } from '../shared/text.ts'
import { isGitIgnored, loadDirGitignore } from './filter/gitignore.ts'
import { isExcludedByPatterns } from './filter/glob.ts'
import { isForbiddenPath } from './filter/secrets.ts'

export const sandboxLimits = {
  maxFileBytes: 512 * 1024,
  maxFilesEnumerated: 100_000,
  maxStepBytes: 24 * 1024,
  maxTotalOutputBytes: 192 * 1024,
  maxTotalReadBytes: 32 * 1024 * 1024,
  maxSnippetBytes: 64 * 1024,
  maxGitignoreBytes: 32 * 1024,
}

function toPosixRelative(rootAbs: string, targetAbs: string): string {
  return path.relative(rootAbs, targetAbs).split(path.sep).join('/')
}

export class WorkspaceSandbox {
  readonly root: string
  private readonly realRoot: string
  readonly subPath: string
  readonly excludePaths: readonly string[]
  readonly files: readonly string[]
  readonly fileSet: ReadonlySet<string>
  readonly truncatedListing: boolean
  private readonly textCache = new Map<string, string>()
  private totalReadBytes = 0

  constructor(rootPath: string, subPath = '', excludePaths: readonly string[] = []) {
    const resolvedRoot = path.resolve(rootPath)
    if (resolvedRoot === path.parse(resolvedRoot).root) {
      fail('path', `Refusing to use filesystem root as workspace: ${resolvedRoot}. Pass an explicit projectPath.`)
    }
    let rootStat: fs.Stats
    try {
      rootStat = fs.lstatSync(resolvedRoot)
    } catch {
      fail('path', `Workspace directory does not exist: ${resolvedRoot}`)
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      fail('path', `Workspace path is not a regular directory: ${resolvedRoot}`)
    }
    let realRoot: string
    try {
      realRoot = fs.realpathSync(resolvedRoot)
    } catch {
      fail('path', `Workspace directory does not exist: ${resolvedRoot}`)
    }
    if (realRoot === path.parse(realRoot).root) {
      fail('path', `Refusing to use filesystem root as workspace: ${resolvedRoot}. Pass an explicit projectPath.`)
    }

    const cleanedSub = trimSlashes(subPath.replaceAll('\\', '/'))
    if (
      cleanedSub.length > 0 &&
      (cleanedSub.split('/').some(part => part === '..' || part === '.') || isForbiddenPath(cleanedSub))
    ) {
      fail('path', 'Only a contained non-sensitive workspace subdirectory is allowed.')
    }

    this.root = resolvedRoot
    this.realRoot = realRoot
    this.subPath = cleanedSub
    this.excludePaths = excludePaths

    const walked = this.enumerateFiles()
    this.files = walked.files
    this.fileSet = new Set(walked.files)
    this.truncatedListing = walked.truncated
  }

  private isContainedRealPath(realPath: string, allowRoot: boolean): boolean {
    if (allowRoot && realPath === this.realRoot) return true
    if (!realPath.startsWith(`${this.realRoot}${path.sep}`)) return false
    return !isForbiddenPath(toPosixRelative(this.realRoot, realPath))
  }

  private walkDirectory(
    dirAbs: string,
    relDir: string,
    rules: GitignoreRule[],
    files: string[],
    state: { scanned: number; truncated: boolean },
  ): void {
    if (state.scanned >= sandboxLimits.maxFilesEnumerated) {
      state.truncated = true
      return
    }
    const nextRules =
      relDir.length === 0 ? rules : loadDirGitignore(dirAbs, relDir, rules, sandboxLimits.maxGitignoreBytes)
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      this.visitEntry(entry, dirAbs, nextRules, files, state)
      if (state.truncated) return
    }
  }

  private visitEntry(
    entry: fs.Dirent,
    dirAbs: string,
    rules: GitignoreRule[],
    files: string[],
    state: { scanned: number; truncated: boolean },
  ): void {
    state.scanned += 1
    if (state.scanned >= sandboxLimits.maxFilesEnumerated) {
      state.truncated = true
      return
    }
    if (entry.isSymbolicLink()) return
    const full = path.join(dirAbs, entry.name)
    const rel = toPosixRelative(this.root, full)
    if (isForbiddenPath(rel) || isExcludedByPatterns(rel, this.excludePaths)) return
    const isDir = entry.isDirectory()
    if ((!isDir && !entry.isFile()) || isGitIgnored(rules, rel, isDir)) return
    if (isDir) {
      this.walkDirectory(full, rel, rules, files, state)
      return
    }
    const scoped = this.subPath.length > 0 ? rel.slice(this.subPath.length + 1) : rel
    if (scoped.length > 0) files.push(scoped)
  }

  private enumerateFiles(): { files: string[]; truncated: boolean } {
    const startAbs = this.subPath.length > 0 ? this.resolveScopedAbsolute('') : this.root
    let startStat: fs.Stats
    try {
      startStat = fs.lstatSync(startAbs)
    } catch {
      fail('path', `Search subdirectory not found: ${this.subPath}`)
    }
    if (startStat.isSymbolicLink() || !startStat.isDirectory()) {
      fail('path', `Search subdirectory is not a regular directory: ${this.subPath}`)
    }
    let realStart: string
    try {
      realStart = fs.realpathSync(startAbs)
    } catch {
      fail('path', `Search subdirectory not found: ${this.subPath}`)
    }
    if (!this.isContainedRealPath(realStart, true)) {
      fail('path', 'Only a contained non-sensitive workspace subdirectory is allowed.')
    }

    const rootRules = loadDirGitignore(this.root, '', [], sandboxLimits.maxGitignoreBytes)
    const files: string[] = []
    const state = { scanned: 0, truncated: false }
    this.walkDirectory(startAbs, this.subPath, rootRules, files, state)
    files.sort()
    return { files, truncated: state.truncated }
  }

  private resolveScopedAbsolute(scopedRel: string): string {
    const combined =
      this.subPath.length > 0 ? (scopedRel.length > 0 ? `${this.subPath}/${scopedRel}` : this.subPath) : scopedRel
    const absolute = path.resolve(this.root, trimLeadingSlashes(combined))
    if (absolute !== this.root && !absolute.startsWith(`${this.root}${path.sep}`)) {
      fail('path', 'Path escapes the workspace.')
    }
    return absolute
  }

  toScopedRel(virtualPath: string): string {
    const normalized = virtualPath.replaceAll('\\', '/').trim()
    if (normalized === '/codebase' || normalized === '/codebase/' || normalized === '.' || normalized === '') {
      return ''
    }
    if (!normalized.startsWith('/codebase/') || normalized.split('/').some(part => part === '..' || part === '.')) {
      fail('path', 'Only contained /codebase virtual paths are permitted.')
    }
    const rel = trimSlashes(normalized.slice('/codebase/'.length))
    if (rel.length > 0 && (isForbiddenPath(rel) || isExcludedByPatterns(rel, this.excludePaths))) {
      fail('path', 'Sensitive, ignored, or excluded paths are forbidden.')
    }
    return rel
  }

  resolveTargetAbsolute(virtualPath: string): { scopedRel: string; absolutePath: string } {
    const scopedRel = this.toScopedRel(virtualPath)
    return { scopedRel, absolutePath: this.resolveScopedAbsolute(scopedRel) }
  }

  toScopedFromAbsolute(absPath: string): string | undefined {
    const resolved = path.resolve(absPath)
    const baseRoot = this.subPath.length > 0 ? path.resolve(this.root, this.subPath) : this.root
    if (resolved !== baseRoot && !resolved.startsWith(`${baseRoot}${path.sep}`)) return undefined
    const scoped = toPosixRelative(baseRoot, resolved)
    return this.fileSet.has(scoped) ? scoped : undefined
  }

  isFile(scopedRel: string): boolean {
    return this.fileSet.has(scopedRel)
  }

  isDir(scopedRel: string): boolean {
    if (scopedRel.length === 0) return true
    const prefix = `${scopedRel}/`
    return this.files.some(file => file.startsWith(prefix))
  }

  filesUnder(scopedRel: string): string[] {
    if (scopedRel.length === 0) return [...this.files]
    const prefix = `${scopedRel}/`
    return this.files.filter(file => file.startsWith(prefix))
  }

  childrenOf(scopedRel: string): { dirs: string[]; files: string[] } {
    const prefix = scopedRel.length > 0 ? `${scopedRel}/` : ''
    const dirs = new Set<string>()
    const files = new Set<string>()
    for (const file of this.files) {
      if (!file.startsWith(prefix)) continue
      const rest = file.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash >= 0) dirs.add(rest.slice(0, slash))
      else files.add(rest)
    }
    return { dirs: [...dirs].sort(), files: [...files].sort() }
  }

  readTextCached(scopedRel: string, signal?: AbortSignal): string {
    checkAborted(signal)
    const cached = this.textCache.get(scopedRel)
    if (cached !== undefined) return cached
    if (!this.fileSet.has(scopedRel)) {
      fail('path', 'Path not found in /codebase. Use tree or ls to discover available paths.')
    }
    const absolute = this.resolveScopedAbsolute(scopedRel)
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(absolute)
    } catch {
      fail('path', 'Path not found in /codebase.')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) fail('path', 'Symlinks or non-regular files are excluded.')
    let realFile: string
    try {
      realFile = fs.realpathSync(absolute)
    } catch {
      fail('path', 'Path not found in /codebase.')
    }
    if (!this.isContainedRealPath(realFile, false)) {
      fail('path', 'Symlinks or non-regular files are excluded.')
    }
    if (stat.size > sandboxLimits.maxFileBytes) fail('bounds', 'File exceeds 512 KiB read limit.')
    if (stat.size + this.totalReadBytes > sandboxLimits.maxTotalReadBytes) {
      fail('bounds', 'Total file read budget exceeded.')
    }

    const content = fs.readFileSync(absolute, 'utf8')
    this.totalReadBytes += Buffer.byteLength(content, 'utf8')
    if (content.includes('\u0000')) fail('path', 'Binary files are excluded.')
    this.textCache.set(scopedRel, content)
    return content
  }
}

export function isNonFatalReadError(error: unknown): boolean {
  return (
    error instanceof DevinError &&
    (error.code === 'path' || (error.code === 'bounds' && error.message.startsWith('File exceeds')))
  )
}
