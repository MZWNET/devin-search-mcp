import process from 'node:process'
import readline from 'node:readline/promises'
import { command, Types } from 'clerc'
import { formatGrantState, writeGrant } from '../auth/grant-store.ts'
import { buildPkceAuthUrl, exchangePkceCode, openBrowser } from '../auth/pkce.ts'
import { encodeDevinCredential, parseJwtExpiry } from '../auth/token.ts'

export const loginCommand = command('login', {
  description: 'Log in to Devin using browser PKCE and store credentials locally',
  flags: {
    code: {
      type: Types.String({ nonEmpty: true }),
      description: 'One-time authorization code (skips interactive prompt)',
    },
    browser: {
      type: Boolean,
      default: true,
      description: 'Open authorization URL in the default browser',
    },
  },
  meta: { mcp: { enabled: false } },
  run: async ({ flags }) => {
    const { url, verifier } = buildPkceAuthUrl()
    process.stderr.write('\nDevin Search login\n')
    process.stderr.write(`1. Open this URL and sign in with your Devin account:\n\n   ${url}\n\n`)
    if (flags.browser) openBrowser(url)

    let code = flags.code
    if (code === undefined) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
      try {
        code = await rl.question('2. Paste the one-time code shown there: ')
      } finally {
        rl.close()
      }
    }

    const token = encodeDevinCredential(await exchangePkceCode(code, verifier))
    const grant = { version: 1 as const, token, ...parseJwtExpiry(token) }
    const savedPath = writeGrant(grant)
    process.stderr.write(`\nSaved to ${savedPath}\n${formatGrantState(grant)}\n`)
  },
})
