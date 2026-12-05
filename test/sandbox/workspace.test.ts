import { describe, expect, it } from 'vitest'
import { verifySnippet } from '../../src/sandbox/snippet.ts'
import { WorkspaceSandbox } from '../../src/sandbox/workspace.ts'
import { createSampleWorkspace, useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

describe('workspaceSandbox', () => {
  it('excludes secrets, symlinks, node_modules, and gitignored files while supporting negations', () => {
    const ws = createSampleWorkspace(makeTempDir)
    expect(new WorkspaceSandbox(ws).files).toEqual(['.gitignore', 'keep.log', 'src/auth/session.ts'])

    const sandbox = new WorkspaceSandbox(ws, '', ['keep.log'])

    expect(sandbox.files).toEqual(['.gitignore', 'src/auth/session.ts'])
    expect(() => sandbox.toScopedRel('/codebase/../etc/passwd')).toThrow()
    expect(() => sandbox.toScopedRel('/codebase/.env')).toThrow()
    expect(() => verifySnippet(sandbox, '/codebase/src/leak.txt', 1, 2)).toThrow()

    const snippet = verifySnippet(sandbox, '/codebase/src/auth/session.ts', 1, 10)
    expect(snippet.endLine).toBe(3)
    expect(snippet.nodeName).toBe('verifySessionToken')
    expect(snippet.numberedContent).toContain('1: export function verifySessionToken')
  })
})
