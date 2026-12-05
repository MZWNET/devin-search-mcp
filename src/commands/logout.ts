import process from 'node:process'
import { command } from 'clerc'
import { clearGrant } from '../auth/grant-store.ts'

export const logoutCommand = command('logout', {
  description: 'Remove locally stored Devin PKCE credentials',
  meta: { mcp: { enabled: false } },
  run: () => {
    const removed = clearGrant()
    process.stdout.write(removed ? 'Cleared local Devin PKCE credentials.\n' : 'No local PKCE credentials found.\n')
  },
})
