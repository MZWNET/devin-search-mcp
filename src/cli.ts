#!/usr/bin/env node
import type { Cli } from 'clerc'
import { cli } from 'clerc'
import { mcpCommand } from 'clerc-plugin-mcp'
import pkg from '../package.json' with { type: 'json' }
import { codeCommand } from './commands/code.ts'
import { loginCommand } from './commands/login.ts'
import { logoutCommand } from './commands/logout.ts'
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
    commands: [
      codeCommand,
      webCommand,
      loginCommand,
      logoutCommand,
      statusCommand,
      mcpCommand({
        globalFlags: false,
        instructions:
          'Read-only Devin search tools. Use devin_code_search for natural-language semantic codebase exploration with cloud GetMQuery/GetEmbeddings reranking (supports projectPath, subPath, treeDepth, maxTurns, maxResults, excludePaths, rerank). Use devin_web_search for Devin cloud web search.',
      }),
    ],
  })
}

if (import.meta.main) {
  await createCli().runMain()
}
