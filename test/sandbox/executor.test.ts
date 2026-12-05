import { describe, expect, it } from 'vitest'
import { SandboxExecutor } from '../../src/sandbox/commands/executor.ts'
import { resolveRipgrepBinary } from '../../src/sandbox/ripgrep.ts'
import { WorkspaceSandbox } from '../../src/sandbox/workspace.ts'
import { createSampleWorkspace, useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

describe('sandboxExecutor', () => {
  it('runs parallel rg/readfile/tree/ls/glob with both ripgrep and JS fallback without leaking secrets', async () => {
    const ws = createSampleWorkspace(makeTempDir)
    const sandbox = new WorkspaceSandbox(ws)
    const rgBin = resolveRipgrepBinary()

    const executors =
      rgBin === undefined
        ? [new SandboxExecutor(sandbox, undefined)]
        : [new SandboxExecutor(sandbox, rgBin), new SandboxExecutor(sandbox, undefined)]
    for (const executor of executors) {
      const output = await executor.executeBatch({
        command1: { type: 'rg', pattern: 'verifySessionToken|DEVIN_SECRET', path: '/codebase' },
        command2: { type: 'readfile', file: '/codebase/src/auth/session.ts', start_line: 1, end_line: 3 },
        command3: { type: 'glob', pattern: '*.ts', path: '/codebase' },
        command4: { type: 'ls', path: '/codebase/src' },
      })

      expect(output).toContain('/codebase/src/auth/session.ts:1:')
      expect(output).not.toContain('.env')
      expect(output).not.toContain('ignored_dir')
      expect(output).not.toContain('node_modules')
      expect(output).toContain('/codebase/src/auth/')
      expect(output).toContain('1: export function verifySessionToken')
    }
  })
})
