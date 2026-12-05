import process from 'node:process'
import { command, Types } from 'clerc'
import { codeSearch } from '../search/code/code-search.ts'

export const codeCommand = command('code <query>', {
  description: 'Semantic codebase search powered by Devin SWE-grep and cloud reranking',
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
    rerank: {
      type: Types.Enum('auto', 'mquery', 'embeddings', 'off'),
      default: 'auto',
      description: 'Cloud semantic reranker mode (auto, mquery, embeddings, off)',
    },
  },
  meta: {
    mcp: {
      name: 'devin_code_search',
      description:
        'AI-driven semantic codebase search powered by Devin SWE-grep and cloud semantic reranking (GetMQuery / GetEmbeddings). ' +
        'Executes read-only local rg/readfile/tree commands (no shell, respects .gitignore and excludes secrets), verifies exact line ranges, and reranks relevant code blocks.',
      readOnly: true,
      idempotent: true,
      openWorld: false,
    },
  },
  run: async ({ args, flags }) => {
    const result = await codeSearch({
      query: args.query,
      projectPath: flags.projectPath,
      subPath: flags.subPath,
      treeDepth: flags.treeDepth,
      maxTurns: flags.maxTurns,
      maxResults: flags.maxResults,
      excludePaths: flags.excludePaths,
      rerank: flags.rerank,
    })
    process.stdout.write(`${result.content}\n`)
  },
})
