import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import * as valibot from 'valibot'
import { fail } from '../errors.ts'
import { writePrivateFileAtomic } from '../shared/private-file.ts'
import { hasControlOrWhitespace, nonEmpty } from '../shared/text.ts'

export interface StoredGrant {
  version: 1
  token: string
  expiresAt: number
  expirySource: 'jwt' | 'fallback'
  revoked?: true
}

const credentialFileName = 'credentials.json'
const maxGrantBytes = 64 * 1024
const minExpiryTime = -8_640_000_000_000_000
const maxExpiryTime = 8_640_000_000_000_000

const storedGrantSchema = valibot.object({
  version: valibot.literal(1),
  token: valibot.pipe(
    valibot.string(),
    valibot.minLength(1),
    valibot.maxLength(16_384),
    valibot.check(value => !hasControlOrWhitespace(value)),
  ),
  expiresAt: valibot.pipe(
    valibot.number(),
    valibot.safeInteger(),
    valibot.minValue(minExpiryTime),
    valibot.maxValue(maxExpiryTime),
  ),
  expirySource: valibot.picklist(['jwt', 'fallback']),
  revoked: valibot.optional(valibot.boolean()),
})

function credentialsDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = nonEmpty(env.DEVIN_SEARCH_CREDENTIALS_DIR)
  if (custom !== undefined) return path.resolve(custom)
  const xdgConfig = nonEmpty(env.XDG_CONFIG_HOME)
  const base = xdgConfig === undefined ? path.join(os.homedir(), '.config') : path.resolve(xdgConfig)
  return path.join(base, 'devin-search-mcp')
}

function legacyCredentialPath(): string {
  return path.join(os.homedir(), '.devin-search-mcp', credentialFileName)
}

export function normalizeGrant(value: unknown): StoredGrant | undefined {
  const parsed = valibot.safeParse(storedGrantSchema, value)
  if (!parsed.success) return undefined
  const grant = parsed.output
  return {
    version: 1,
    token: grant.token,
    expiresAt: grant.expiresAt,
    expirySource: grant.expirySource,
    ...(grant.revoked === true ? { revoked: true } : {}),
  }
}

export function isGrantAvailable(grant: StoredGrant | undefined): grant is StoredGrant {
  return grant !== undefined && grant.revoked !== true && grant.expiresAt > Date.now()
}

function readGrantFile(filePath: string): StoredGrant | undefined {
  try {
    const stat = fs.lstatSync(filePath)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxGrantBytes) return undefined
    const raw = fs.readFileSync(filePath, 'utf8')
    return normalizeGrant(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function primaryCredentialPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = credentialsDir(env)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(dir)
  if (stat.isSymbolicLink() || !stat.isDirectory()) fail('storage', 'Credential directory is unsafe.')
  return path.join(dir, credentialFileName)
}

export function readGrant(env: NodeJS.ProcessEnv = process.env): { grant: StoredGrant; filePath: string } | undefined {
  const custom = nonEmpty(env.DEVIN_SEARCH_CREDENTIALS_DIR)
  const primary = path.join(credentialsDir(env), credentialFileName)
  const primaryGrant = readGrantFile(primary)
  if (primaryGrant !== undefined) return { grant: primaryGrant, filePath: primary }
  if (custom === undefined) {
    const legacy = legacyCredentialPath()
    const legacyGrant = readGrantFile(legacy)
    if (legacyGrant !== undefined) return { grant: legacyGrant, filePath: legacy }
  }
  return undefined
}

export function writeGrant(grant: StoredGrant, env: NodeJS.ProcessEnv = process.env): string {
  const filePath = primaryCredentialPath(env)
  writePrivateFileAtomic(filePath, JSON.stringify(grant))
  return filePath
}

export function clearGrant(env: NodeJS.ProcessEnv = process.env): boolean {
  let removed = false
  const primary = path.join(credentialsDir(env), credentialFileName)
  const candidates =
    nonEmpty(env.DEVIN_SEARCH_CREDENTIALS_DIR) === undefined ? [primary, legacyCredentialPath()] : [primary]
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fs.rmSync(candidate, { force: true })
        removed = true
      }
    } catch {}
  }
  return removed
}

export function formatGrantState(grant: StoredGrant | undefined): string {
  if (grant === undefined) return 'No stored PKCE grant.'
  if (grant.revoked === true) return 'PKCE grant was rejected by provider; run `devin-search-mcp login` again.'
  const when = new Date(grant.expiresAt).toISOString()
  return grant.expiresAt > Date.now()
    ? `PKCE grant active (expires ${when}, ${grant.expirySource}).`
    : `PKCE grant expired at ${when} (${grant.expirySource}); run \`devin-search-mcp login\` again.`
}
