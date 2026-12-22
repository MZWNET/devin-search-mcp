import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { DevinError } from '../../src/errors.ts'
import { verifySnippet } from '../../src/sandbox/snippet.ts'
import { WorkspaceSandbox } from '../../src/sandbox/workspace.ts'
import { createSampleWorkspace, useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

describe('workspaceSandbox', () => {
  it('excludes secrets, symlinks, node_modules, and gitignored files while supporting negations', () => {
    const ws = createSampleWorkspace(makeTempDir)
    expect(new WorkspaceSandbox(ws).files).toEqual(['.gitignore', 'keep.log', 'src/auth/session.ts'])

    const longLines = Array.from({ length: 450 }, (_, index) => `const line${index + 1} = ${index + 1}`).join('\n')
    fs.writeFileSync(path.join(ws, 'src', 'long.ts'), `${longLines}\n`)

    const sandbox = new WorkspaceSandbox(ws, '', ['keep.log'])

    expect(sandbox.files).toEqual(['.gitignore', 'src/auth/session.ts', 'src/long.ts'])
    expect(() => sandbox.toScopedRel('/codebase/../etc/passwd')).toThrow()
    expect(() => sandbox.toScopedRel('/codebase/.env')).toThrow()
    expect(() => verifySnippet(sandbox, '/codebase/src/leak.txt', 1, 2)).toThrow()

    const snippet = verifySnippet(sandbox, '/codebase/src/auth/session.ts', 1, 10)
    expect(snippet.endLine).toBe(3)
    expect(snippet.numberedContent).toContain('1: export function verifySessionToken')

    const clamped = verifySnippet(sandbox, '/codebase/src/long.ts', 1, 500)
    expect(clamped.startLine).toBe(1)
    expect(clamped.endLine).toBe(400)
  })

  it('rejects the filesystem root as workspace', () => {
    const fsRoot = path.parse(process.cwd()).root
    expect(() => new WorkspaceSandbox(fsRoot)).toThrow(DevinError)
    expect(() => new WorkspaceSandbox(fsRoot)).toThrow(expect.objectContaining({ code: 'path' }))
  })

  it('rejects a subPath that escapes the workspace through an intermediate symlink', () => {
    const ws = createSampleWorkspace(makeTempDir)
    const outside = makeTempDir('devin-outside-')
    fs.mkdirSync(path.join(outside, 'nested'), { recursive: true })
    fs.writeFileSync(path.join(outside, 'nested', 'data.txt'), 'outside\n')
    fs.symlinkSync(outside, path.join(ws, 'escape'))

    expect(() => new WorkspaceSandbox(ws, 'escape/nested')).toThrow(expect.objectContaining({ code: 'path' }))
  })

  it('rejects reading a path whose parent directory is replaced by a symlink', () => {
    const ws = createSampleWorkspace(makeTempDir)
    const outside = makeTempDir('devin-outside-read-')
    fs.mkdirSync(path.join(outside, 'auth'), { recursive: true })
    fs.writeFileSync(path.join(outside, 'auth', 'session.ts'), 'outside\n')
    const sandbox = new WorkspaceSandbox(ws)
    const srcDir = path.join(ws, 'src')
    fs.rmSync(srcDir, { recursive: true, force: true })
    fs.symlinkSync(outside, srcDir)

    expect(() => sandbox.readTextCached('src/auth/session.ts')).toThrow(expect.objectContaining({ code: 'path' }))
  })
})
