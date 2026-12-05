import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { resolveCredential } from '../../src/auth/credentials.ts'
import { getCliCredentialCandidates, getDesktopDbCandidates } from '../../src/auth/sources/paths.ts'
import { DevinError } from '../../src/errors.ts'
import { useTempDirs } from '../helpers.ts'

const makeTempDir = useTempDirs()

function createVscdb(filePath: string, apiKey: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const db = new DatabaseSync(filePath)
  try {
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)')
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('windsurfAuthStatus', JSON.stringify({ apiKey }))
  } finally {
    db.close()
  }
}

describe('resolveCredential', () => {
  it('prefers DEVIN_API_KEY over explicit file and PKCE grant', () => {
    const dir = makeTempDir('devin-auth-env-')
    const tokenFile = path.join(dir, 'token.txt')
    fs.writeFileSync(tokenFile, 'sk-ws-file-token')

    const resolved = resolveCredential({
      env: {
        DEVIN_API_KEY: 'hdr.payload.sig',
        DEVIN_TOKEN_FILE: tokenFile,
        DEVIN_SEARCH_CREDENTIALS_DIR: dir,
      },
      homeDir: dir,
    })

    expect(resolved.source).toBe('env')
    expect(resolved.token).toBe('devin-session-token$hdr.payload.sig')
  })

  it('reads plain text, TOML, JSON, and symlinked DEVIN_TOKEN_FILE without falling back on error', () => {
    const dir = makeTempDir('devin-auth-file-')
    const targetSecret = path.join(dir, 'agenix-secret')
    const symlinkSecret = path.join(dir, 'secret-link')
    fs.writeFileSync(targetSecret, 'sk-ws-agenix-secret\n')
    fs.symlinkSync(targetSecret, symlinkSecret)

    const fromSymlink = resolveCredential({
      env: { DEVIN_TOKEN_FILE: symlinkSecret, DEVIN_SEARCH_CREDENTIALS_DIR: dir },
      homeDir: dir,
    })
    expect(fromSymlink.source).toBe('tokenFile')
    expect(fromSymlink.token).toBe('sk-ws-agenix-secret')

    const dbPath = path.join(dir, 'state.vscdb')
    createVscdb(dbPath, 'sk-ws-sqlite-token')
    const fromSqlite = resolveCredential({
      env: { WINDSURF_CREDENTIALS_DB: dbPath, DEVIN_SEARCH_CREDENTIALS_DIR: dir },
      homeDir: dir,
    })
    expect(fromSqlite.source).toBe('tokenFile')
    expect(fromSqlite.token).toBe('sk-ws-sqlite-token')

    const missing = path.join(dir, 'missing.toml')
    expect(() =>
      resolveCredential({
        env: { DEVIN_TOKEN_FILE: missing, DEVIN_API_KEY: '' },
        homeDir: dir,
      }),
    ).toThrow(DevinError)
  })

  it('discovers Devin CLI credentials.toml and desktop state.vscdb across platforms', () => {
    expect(getCliCredentialCandidates('darwin', '/Users/test')).toEqual([
      '/Users/test/.local/share/devin/credentials.toml',
    ])
    expect(getCliCredentialCandidates('linux', '/home/test')).toEqual([
      '/home/test/.local/share/devin/credentials.toml',
    ])
    expect(getCliCredentialCandidates('win32', 'C:\\Users\\test')).toEqual([])
    expect(
      getDesktopDbCandidates('win32', 'C:\\Users\\test', { APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }),
    ).toEqual([
      'C:\\Users\\test\\AppData\\Roaming\\Devin\\User\\globalStorage\\state.vscdb',
      'C:\\Users\\test\\AppData\\Roaming\\Windsurf\\User\\globalStorage\\state.vscdb',
    ])

    const dir = makeTempDir('devin-auth-cli-')
    const credDir = makeTempDir('devin-auth-empty-')
    const cliToml = path.join(dir, '.local', 'share', 'devin', 'credentials.toml')
    fs.mkdirSync(path.dirname(cliToml), { recursive: true })
    fs.writeFileSync(cliToml, 'api_key = "sk-ws-devin-cli"\n')

    const cliCred = resolveCredential({
      env: { DEVIN_SEARCH_CREDENTIALS_DIR: credDir },
      platform: 'darwin',
      homeDir: dir,
    })
    expect(cliCred.source).toBe('devinCli')
    expect(cliCred.token).toBe('sk-ws-devin-cli')

    fs.rmSync(cliToml)
    const dbCandidates = getDesktopDbCandidates('darwin', dir, {})
    createVscdb(dbCandidates[0], 'desktop.jwt.token')
    const desktopCred = resolveCredential({
      env: { DEVIN_SEARCH_CREDENTIALS_DIR: credDir },
      platform: 'darwin',
      homeDir: dir,
    })
    expect(desktopCred.source).toBe('desktopDb')
    expect(desktopCred.token).toBe('devin-session-token$desktop.jwt.token')
  })
})
