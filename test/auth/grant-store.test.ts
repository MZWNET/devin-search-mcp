import fs from 'node:fs'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { clearGrant, readGrant, writeGrant } from '../../src/auth/grant-store.ts'
import { useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

describe('grant store', () => {
  it('writes 0600 PKCE grants atomically and clears them on logout', () => {
    const dir = makeTempDir('devin-grant-')
    const env = { DEVIN_SEARCH_CREDENTIALS_DIR: dir }
    const saved = writeGrant(
      {
        version: 1,
        token: 'devin-session-token$abc.def.ghi',
        expiresAt: Date.now() + 60_000,
        expirySource: 'jwt',
      },
      env,
    )
    if (process.platform !== 'win32') {
      expect(fs.statSync(saved).mode & 0o777).toBe(0o600)
    }
    expect(readGrant(env)?.grant.token).toBe('devin-session-token$abc.def.ghi')
    expect(clearGrant(env)).toBe(true)
    expect(readGrant(env)).toBeUndefined()
  })
})
