import type { WorkspaceSandbox } from '../workspace.ts'
import type { NormalizedCommand } from './schema.ts'
import { Buffer } from 'node:buffer'
import { DevinError, fail } from '../../errors.ts'
import { checkAborted } from '../../shared/abort.ts'
import { resolveRipgrepBinary } from '../ripgrep.ts'
import { sandboxLimits } from '../workspace.ts'
import { executeGlob, executeListOrTree, executeReadFile } from './fs-ops.ts'
import { executeSandboxedRg } from './rg.ts'
import { maxCommandsPerTurn, parseBatchCommands, resultMaxLines } from './schema.ts'

const lineMaxChars = 250

function truncateCommandOutput(text: string): string {
  const lines = text.split('\n')
  const capped = lines
    .slice(0, resultMaxLines)
    .map(line => (line.length > lineMaxChars ? line.slice(0, lineMaxChars) : line))
  if (lines.length > resultMaxLines) capped.push('... (lines truncated) ...')
  return capped.join('\n')
}

export class SandboxExecutor {
  readonly sandbox: WorkspaceSandbox
  readonly rgBinary?: string
  readonly collectedRgPatterns: string[] = []
  partial = false
  private outputBytes = 0

  constructor(sandbox: WorkspaceSandbox, rgBinary = resolveRipgrepBinary()) {
    this.sandbox = sandbox
    this.rgBinary = rgBinary
  }

  private retain(text: string): string {
    const truncated = truncateCommandOutput(text)
    const clipped = Buffer.from(truncated).subarray(0, sandboxLimits.maxStepBytes).toString('utf8')
    this.outputBytes += Buffer.byteLength(clipped, 'utf8')
    if (this.outputBytes > sandboxLimits.maxTotalOutputBytes) {
      fail('bounds', 'Total command output budget exceeded.')
    }
    return clipped
  }

  private async executeOne(cmd: NormalizedCommand, signal?: AbortSignal): Promise<string> {
    checkAborted(signal)
    if (cmd.op === 'readfile') return this.retain(executeReadFile(this.sandbox, cmd, signal))
    if (cmd.op === 'ls' || cmd.op === 'tree') return this.retain(executeListOrTree(this.sandbox, cmd))
    if (cmd.op === 'glob') {
      const result = executeGlob(this.sandbox, cmd)
      if (result.partial) this.partial = true
      return this.retain(result.text)
    }
    if (cmd.pattern !== undefined && cmd.pattern.length > 0 && !this.collectedRgPatterns.includes(cmd.pattern)) {
      this.collectedRgPatterns.push(cmd.pattern)
    }
    const result = await executeSandboxedRg(this.sandbox, this.rgBinary, cmd, signal)
    if (result.partial) this.partial = true
    return this.retain(result.text)
  }

  async executeBatch(toolArgs: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const { admitted, truncatedBatch } = parseBatchCommands(toolArgs)

    const results = await Promise.all(
      admitted.map(async ({ key, cmd }) => {
        try {
          return `<${key}_result>\n${await this.executeOne(cmd, signal)}\n</${key}_result>`
        } catch (error) {
          if (error instanceof DevinError && (error.code === 'path' || error.code === 'bounds')) {
            return `<${key}_result>\n[DENIED] ${error.message}\n</${key}_result>`
          }
          throw error
        }
      }),
    )

    if (truncatedBatch) {
      this.partial = true
      results.push(`[PARTIAL] Only command1..command${maxCommandsPerTurn} were executed per turn.`)
    }
    return results.join('\n')
  }
}
