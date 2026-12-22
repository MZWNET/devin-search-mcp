#!/usr/bin/env node
import type { Cli } from 'clerc'
import { cli } from 'clerc'
import pkg from '../package.json' with { type: 'json' }
import { codeCommand } from './commands/code.ts'
import { loginCommand } from './commands/login.ts'
import { logoutCommand } from './commands/logout.ts'
import { mcpCommand } from './commands/mcp.ts'
import { statusCommand } from './commands/status.ts'
import { webCommand } from './commands/web.ts'
import { DevinError } from './errors.ts'

export function createCli(): Cli {
  return cli({
    name: 'devin-search-mcp',
    version: pkg.version,
    description: 'Devin semantic codebase search and web search CLI and MCP server',
    onError: (error, ctx) => {
      if (error instanceof DevinError) {
        ctx.terminal.stderr(`error: ${error.message}\n`)
        return true
      }
      return false
    },
    commands: [codeCommand, webCommand, loginCommand, logoutCommand, statusCommand, mcpCommand],
  })
}

if (import.meta.main) {
  await createCli().runMain()
}
