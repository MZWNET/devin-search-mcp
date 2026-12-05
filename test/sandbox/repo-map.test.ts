import { describe, expect, it } from 'vitest'
import { buildRepoMap } from '../../src/sandbox/repo-map/repo-map.ts'
import { resolveRipgrepBinary } from '../../src/sandbox/ripgrep.ts'
import { WorkspaceSandbox } from '../../src/sandbox/workspace.ts'
import { createSampleWorkspace, useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

describe('repoMap', () => {
  it('builds directory trees and query-driven hotspot anchors', () => {
    const ws = createSampleWorkspace(makeTempDir)
    const sandbox = new WorkspaceSandbox(ws)
    const map = buildRepoMap(sandbox, 'how verifySessionToken works', 3, resolveRipgrepBinary())
    expect(map.tree).toContain('session.ts')
    expect(map.anchors).toContain('/codebase/src/auth/session.ts')
  })
})
