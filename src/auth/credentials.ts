import type { StoredGrant } from './grant-store.ts'
import fs from 'node:fs'
import os from 'node:os'
import process from 'node:process'
import { fail } from '../errors.ts'
import { nonEmpty } from '../shared/text.ts'
import { isGrantAvailable, readGrant, writeGrant } from './grant-store.ts'
import { getCliCredentialCandidates, getDesktopDbCandidates } from './sources/paths.ts'
import { extractTokenFromSqlite } from './sources/sqlite.ts'
import { readExplicitTokenFile } from './sources/token-file.ts'
import { extractTokenFromToml } from './sources/toml.ts'
import { encodeDevinCredential, parseJwtExpiry, validateExtractedToken } from './token.ts'

export type CredentialSource = 'env' | 'tokenFile' | 'pkce' | 'devinCli' | 'desktopDb'

export interface ResolvedCredential {
  rawToken: string
  token: string
  source: CredentialSource
  sourcePath?: string
  expiresAt?: number
  expirySource?: 'jwt' | 'fallback'
  grant?: StoredGrant
}

export interface CredentialOptions {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  homeDir?: string
}

function buildCredential(raw: string, source: CredentialSource, sourcePath?: string): ResolvedCredential {
  const validated = validateExtractedToken(raw, sourcePath ?? 'environment variable')
  const { expiresAt, expirySource } = parseJwtExpiry(validated)
  return {
    rawToken: validated,
    token: encodeDevinCredential(validated),
    source,
    ...(sourcePath === undefined ? {} : { sourcePath }),
    expiresAt,
    expirySource,
  }
}

function tryFirstToken(
  paths: readonly string[],
  source: 'devinCli' | 'desktopDb',
  extract: (filePath: string) => string | undefined,
): ResolvedCredential | undefined {
  for (const candidate of paths) {
    if (!fs.existsSync(candidate)) continue
    try {
      const extracted = extract(candidate)
      if (extracted !== undefined) return buildCredential(extracted, source, candidate)
    } catch {}
  }
  return undefined
}

export function resolveCredential(options: CredentialOptions = {}): ResolvedCredential {
  const env = options.env ?? process.env
  const platformName = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()

  const envToken = nonEmpty(env.DEVIN_API_KEY) ?? nonEmpty(env.WINDSURF_API_KEY)
  if (envToken !== undefined) return buildCredential(envToken, 'env')

  const explicitFile = nonEmpty(env.DEVIN_TOKEN_FILE) ?? nonEmpty(env.WINDSURF_CREDENTIALS_DB)
  if (explicitFile !== undefined) {
    const fileResult = readExplicitTokenFile(explicitFile)
    return buildCredential(fileResult.rawToken, 'tokenFile', fileResult.resolvedPath)
  }

  const stored = readGrant(env)
  if (stored !== undefined && isGrantAvailable(stored.grant)) {
    return {
      rawToken: stored.grant.token,
      token: encodeDevinCredential(stored.grant.token),
      source: 'pkce',
      sourcePath: stored.filePath,
      expiresAt: stored.grant.expiresAt,
      expirySource: stored.grant.expirySource,
      grant: stored.grant,
    }
  }

  const fromCli = tryFirstToken(getCliCredentialCandidates(platformName, homeDir), 'devinCli', filePath =>
    extractTokenFromToml(fs.readFileSync(filePath, 'utf8')),
  )
  if (fromCli !== undefined) return fromCli

  const fromDesktop = tryFirstToken(
    getDesktopDbCandidates(platformName, homeDir, env),
    'desktopDb',
    extractTokenFromSqlite,
  )
  if (fromDesktop !== undefined) return fromDesktop

  if (stored?.grant.revoked === true) {
    fail('auth', 'Stored Devin session was rejected; run `devin-search-mcp login` or `devin auth login`.')
  }
  if (stored !== undefined) {
    fail('auth', 'Stored Devin session expired; run `devin-search-mcp login` or `devin auth login`.')
  }
  fail(
    'auth',
    'No Devin credentials found. Run `devin-search-mcp login`, `devin auth login`, or set DEVIN_API_KEY / DEVIN_TOKEN_FILE.',
  )
}

export function revokePkceCredential(cred: ResolvedCredential, env: NodeJS.ProcessEnv = process.env): void {
  if (cred.source !== 'pkce') return
  const current = readGrant(env)
  if (current !== undefined && encodeDevinCredential(current.grant.token) === cred.token) {
    writeGrant({ ...current.grant, revoked: true }, env)
  }
}
