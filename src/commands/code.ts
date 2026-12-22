import path from 'node:path'
import process from 'node:process'
import { command, Types } from 'clerc'
import { fail } from '../errors.ts'
import { codeSearch } from '../search/code/code-search.ts'

export const codeCommand = command('code <query>', {
  description: 'Semantic codebase search powered by Devin SWE-grep',
  args: {
    query: {
      type: Types.String({ trim: true, nonEmpty: true, maxLength: 8192 }),
      description: 'Natural language question or semantic description of the code to find',
    },
  },
  flags: {
    projectPath: {
      type: Types.String({ nonEmpty: true }),
      short: 'p',
      description: 'Absolute path to target repository root (default: cwd or DEVIN_SEARCH_WORKSPACE)',
      meta: {
        mcp: {
          required: true,
          schema: {
            type: 'string',
            minLength: 1,
            description: 'Absolute path to target repository root',
          },
        },
      },
    },
    subPath: {
      type: Types.String({ nonEmpty: true }),
      description: 'Optional workspace-relative subdirectory to narrow the search',
    },
    treeDepth: {
      type: Types.Integer({ min: 1, max: 6 }),
      default: 3,
      description: 'Initial directory tree depth sent to SWE-grep (1-6)',
    },
    maxTurns: {
      type: Types.Integer({ min: 1, max: 6 }),
      default: 4,
      description: 'Maximum cloud planning turns (1-6)',
    },
    maxResults: {
      type: Types.Integer({ min: 1, max: 20 }),
      short: 'n',
      default: 8,
      description: 'Maximum verified files to return (1-20)',
    },
    excludePaths: {
      type: Types.String({ nonEmpty: true }),
      multiple: true,
      description: 'Extra directory or file glob patterns to exclude; repeatable',
    },
  },
  meta: {
    mcp: {
      name: 'devin_code_search',
      description:
        'AI-driven semantic codebase search powered by Devin SWE-grep. ' +
        'Executes read-only local rg/readfile/tree commands (no shell, respects .gitignore and excludes secrets) and verifies exact line ranges.',
      readOnly: true,
      idempotent: true,
      openWorld: false,
    },
  },
  run: async ({ args, flags }) => {
    // @clerc/plugin-mcp sets CLERC_MCP=1 when spawning tool calls
    if (process.env.CLERC_MCP === '1') {
      if (flags.projectPath === undefined || flags.projectPath.length === 0) {
        fail('path', 'projectPath is required when running via MCP.')
      }
      if (!path.isAbsolute(flags.projectPath)) {
        fail('path', `projectPath must be an absolute path when running via MCP: ${flags.projectPath}`)
      }
    }
    const result = await codeSearch({
      query: args.query,
      projectPath: flags.projectPath,
      subPath: flags.subPath,
      treeDepth: flags.treeDepth,
      maxTurns: flags.maxTurns,
      maxResults: flags.maxResults,
      excludePaths: flags.excludePaths,
    })
    process.stdout.write(`${result.content}\n`)
  },
})
