import process from 'node:process'
import { command } from 'clerc'
import { resolveCredential } from '../auth/credentials.ts'
import { formatGrantState, readGrant } from '../auth/grant-store.ts'
import { DevinError } from '../errors.ts'
import { resolveRipgrepBinary } from '../sandbox/ripgrep.ts'

export const statusCommand = command('status', {
  description: 'Show active Devin credential source and local ripgrep availability',
  meta: { mcp: { enabled: false } },
  run: () => {
    const lines: string[] = []
    try {
      const resolved = resolveCredential()
      const expiryNote =
        resolved.expiresAt === undefined ? '' : `, expires ${new Date(resolved.expiresAt).toISOString()}`
      const pathNote = resolved.sourcePath === undefined ? '' : ` (${resolved.sourcePath})`
      lines.push(`Auth: ready via ${resolved.source}${pathNote}${expiryNote}`)
    } catch (error) {
      lines.push(`Auth: ${error instanceof DevinError ? error.message : String(error)}`)
      const stored = readGrant()
      if (stored !== undefined) lines.push(`PKCE store: ${formatGrantState(stored.grant)} (${stored.filePath})`)
    }
    const rg = resolveRipgrepBinary()
    lines.push(`ripgrep: ${rg ?? 'not found in PATH (using built-in JS scanner fallback)'}`)
    process.stdout.write(`${lines.join('\n')}\n`)
  },
})
