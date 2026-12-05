import process from 'node:process'
import { command, Types } from 'clerc'
import { webSearch } from '../search/web/web-search.ts'

export const webCommand = command('web <query>', {
  description: 'Search the web using Devin cloud web search',
  args: {
    query: {
      type: Types.String({ trim: true, nonEmpty: true, maxLength: 8192 }),
      description: 'Web search query',
    },
  },
  flags: {
    maxResults: {
      type: Types.Integer({ min: 1, max: 10 }),
      short: 'n',
      default: 5,
      description: 'Maximum web results to return (1-10)',
    },
  },
  meta: {
    mcp: {
      name: 'devin_web_search',
      description: 'Read-only Devin cloud web search returning clean source URLs and snippets.',
      readOnly: true,
      idempotent: true,
      openWorld: true,
    },
  },
  run: async ({ args, flags }) => {
    const result = await webSearch({
      query: args.query,
      maxResults: flags.maxResults,
    })
    process.stdout.write(`${result.content}\n`)
  },
})
